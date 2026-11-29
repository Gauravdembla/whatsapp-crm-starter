import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { integrationSettings, jobs } from '@aoe/db';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { AUTO_SYNC_KINDS, SHEET_SYNC_AUTO_KEY, SHEET_SYNC_KEY } from './schemas.js';
import { getGoogleSheetsClient } from '../../lib/google-sheets.js';
import { isDateTab, tabDate } from './import.js';
import type { z } from 'zod';
import type { sheetSourceInput } from './schemas.js';

type SourceInput = z.infer<typeof sheetSourceInput>;
interface StoredSource extends SourceInput { lastSyncedAt?: string | null; lastResult?: Record<string, unknown> | null; syncedTabs?: Record<string, string> }
interface Stored { sources?: StoredSource[] }
export interface AutoSyncRun { at: string; queued: string[]; skipped: string[]; error: string | null }
interface AutoStored { enabled?: boolean; lastRun?: AutoSyncRun | null }

function historySource<T extends { id: string; kind: string }>(sources: T[], id: string): T {
  const src = sources.find(s => s.id === id);
  if (!src) throw notFound('Sheet source');
  if (src.kind !== 'history') throw badRequest('People can only be brought in from a send-history sheet');
  return src;
}

/** Which spreadsheets the CRM pulls from, and what each run found. */
export function sheetSyncService(app: FastifyInstance) {
  const db = app.db;

  async function load(): Promise<StoredSource[]> {
    const [row] = await db.select().from(integrationSettings).where(eq(integrationSettings.key, SHEET_SYNC_KEY)).limit(1);
    return ((row?.config as Stored | undefined)?.sources ?? []);
  }

  async function save(sources: StoredSource[]) {
    await db.insert(integrationSettings).values({ key: SHEET_SYNC_KEY, config: { sources } })
      .onConflictDoUpdate({ target: integrationSettings.key, set: { config: { sources }, updatedAt: new Date() } });
  }

  /** Sources a queued or running sync already covers. */
  async function busySources(): Promise<Set<string>> {
    const active = await db.select({ params: jobs.params }).from(jobs)
      .where(and(eq(jobs.type, QUEUES.sheetSync), inArray(jobs.status, ['queued', 'running'])));
    return new Set(active.flatMap(j => ((j.params as { sourceIds?: string[] }).sourceIds ?? [])));
  }

  async function loadAuto(): Promise<AutoStored> {
    const [row] = await db.select().from(integrationSettings).where(eq(integrationSettings.key, SHEET_SYNC_AUTO_KEY)).limit(1);
    return (row?.config as AutoStored | undefined) ?? {};
  }
  async function saveAuto(patch: AutoStored) {
    const config = { ...(await loadAuto()), ...patch };
    await db.insert(integrationSettings).values({ key: SHEET_SYNC_AUTO_KEY, config })
      .onConflictDoUpdate({ target: integrationSettings.key, set: { config, updatedAt: new Date() } });
  }
  const autoOut = (a: AutoStored) => ({ enabled: a.enabled ?? true, everyMinutes: 60, kinds: [...AUTO_SYNC_KINDS], lastRun: a.lastRun ?? null });

  return {
    async list() {
      return {
        sources: (await load()).map(s => ({
          id: s.id, kind: s.kind, label: s.label, spreadsheetId: s.spreadsheetId, tab: s.tab ?? null,
          lastSyncedAt: s.lastSyncedAt ? new Date(s.lastSyncedAt) : null,
          lastResult: s.lastResult ?? null,
        })),
      };
    },

    async replace(sources: SourceInput[], req: FastifyRequest) {
      const ids = new Set<string>();
      for (const s of sources) {
        if (ids.has(s.id)) throw badRequest(`Two sources share the id "${s.id}"`);
        ids.add(s.id);
        if (s.kind !== 'history' && !s.tab) throw badRequest(`"${s.label}" needs a tab name`);
      }
      const existing = new Map((await load()).map(s => [s.id, s]));
      await save(sources.map(s => ({ ...s, lastSyncedAt: existing.get(s.id)?.lastSyncedAt ?? null, lastResult: existing.get(s.id)?.lastResult ?? null, ...(existing.get(s.id)?.syncedTabs ? { syncedTabs: existing.get(s.id)!.syncedTabs! } : {}) })));
      await audit(db, req, { action: 'sheet_sync.configure', entityType: 'integration_settings', entityId: SHEET_SYNC_KEY, changes: { after: { sources: sources.map(s => s.id) } } });
      return this.list();
    },

    /** One source, or all of them in the order they are configured. */
    /** Each sheet syncs on its own; only a second sync of a sheet that is already syncing is refused. */
    async run(sourceId: string | undefined, tabs: string[] | undefined, req: FastifyRequest) {
      const sources = await load();
      if (!sources.length) throw badRequest('No sheets are configured to sync yet');
      const chosen = sourceId ? sources.filter(s => s.id === sourceId) : sources;
      if (!chosen.length) throw notFound('Sheet source');
      if (tabs) {
        if (!sourceId || chosen[0]!.kind !== 'history') throw badRequest('Dates can only be chosen for one campaign-dates sheet');
        const bad = tabs.filter(t => !isDateTab(t));
        if (bad.length) throw badRequest(`Not a date tab: ${bad.slice(0, 3).join(', ')}`);
      }
      const busy = await busySources();
      const clash = chosen.find(s => busy.has(s.id));
      if (clash) throw conflict('sync_running', `"${clash.label}" is already syncing. Wait for it to finish, then sync again.`);
      const jobId = await enqueueTrackedJob(app, QUEUES.sheetSync, { sourceIds: chosen.map(s => s.id), ...(tabs ? { tabs } : {}) }, {
        createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
        total: tabs ? tabs.length : chosen.length,
        singletonKey: `sheet-sync:${sourceId ?? 'all'}`,
      });
      await audit(db, req, { action: 'sheet_sync.run', entityType: 'integration_settings', entityId: SHEET_SYNC_KEY, changes: { after: { sources: chosen.map(s => s.id), ...(tabs ? { tabs } : {}) } } });
      return { jobId, sources: chosen.map(s => s.id) };
    },

    async auto() { return autoOut(await loadAuto()); },
    async setAuto(enabled: boolean, req: FastifyRequest) {
      await saveAuto({ enabled });
      await audit(db, req, { action: 'sheet_sync.auto_configure', entityType: 'integration_settings', entityId: SHEET_SYNC_AUTO_KEY, changes: { after: { enabled } } });
      return autoOut(await loadAuto());
    },

    /**
     * the owner (13 Oct 2026): payments, unsubscribers and the WABA sender sheet sync by themselves every hour, each as
     * its own job, so nobody has to remember. A sheet that is already syncing is left alone; switched off, nothing runs.
     */
    async runAuto(): Promise<AutoSyncRun | null> {
      const state = await loadAuto();
      if (state.enabled === false) return null;
      const run: AutoSyncRun = { at: new Date().toISOString(), queued: [], skipped: [], error: null };
      try {
        const busy = await busySources();
        for (const s of (await load()).filter(s => (AUTO_SYNC_KINDS as readonly string[]).includes(s.kind))) {
          if (busy.has(s.id)) { run.skipped.push(s.label); continue; }
          await enqueueTrackedJob(app, QUEUES.sheetSync, { sourceIds: [s.id] }, { createdBy: null, total: 1, singletonKey: `sheet-sync:${s.id}` });
          run.queued.push(s.label);
        }
        if (run.queued.length) await audit(db, null, { action: 'sheet_sync.auto', entityType: 'integration_settings', entityId: SHEET_SYNC_AUTO_KEY, changes: { after: { queued: run.queued, skipped: run.skipped } } });
      } catch (err) { run.error = (err as Error).message.slice(0, 300); }
      await saveAuto({ lastRun: run });
      return run;
    },

    /**
     * Only a campaign-date tab (26-09-2026) holds the people a send went to. The same workbooks keep
     * sender numbers, credentials and wallet logs in other tabs, and those must never become contacts.
     * Newest date first.
     */
    async tabs(sourceId: string) {
      const src = historySource(await load(), sourceId);
      const info = await (await getGoogleSheetsClient(app)).getSpreadsheet(src.spreadsheetId);
      const synced = src.syncedTabs ?? {};
      const dated = info.sheets.map(t => t.trim()).map(name => ({ name, sentAt: tabDate(name) })).filter((t): t is { name: string; sentAt: Date } => t.sentAt !== null);
      return {
        tabs: dated.sort((x, y) => y.sentAt.getTime() - x.sentAt.getTime())
          .map(t => ({ name: t.name, dated: true, sentAt: t.sentAt, syncedAt: synced[t.name] ? new Date(synced[t.name]!) : null })),
      };
    },

    async addMissing(sourceId: string, body: { tab: string; dryRun: boolean }, req: FastifyRequest) {
      const src = historySource(await load(), sourceId);
      if (!(await this.tabs(sourceId)).tabs.some(t => t.name === body.tab.trim())) throw badRequest(`"${body.tab}" is not a tab people can be brought in from`);
      const [busy] = await db.select({ id: jobs.id }).from(jobs)
        .where(and(eq(jobs.type, QUEUES.sheetMissingContacts), inArray(jobs.status, ['queued', 'running']), sql`${jobs.params}->>'sourceId' = ${src.id}`)).limit(1);
      if (busy) throw conflict('sheet_job_running', 'This sheet is already being read. Wait for it to finish, then try again.');
      const jobId = await enqueueTrackedJob(app, QUEUES.sheetMissingContacts, { sourceId: src.id, tab: body.tab.trim(), dryRun: body.dryRun }, {
        createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
      });
      if (!body.dryRun) await audit(db, req, { action: 'sheet_sync.add_missing', entityType: 'integration_settings', entityId: SHEET_SYNC_KEY, changes: { after: { source: src.id, tab: body.tab } } });
      return { jobId };
    },

    /** Called by the worker once a source finishes, so the page can show what each run found. */
    /** Re-reads the config just before writing: another sheet's sync may have finished meanwhile. */
    async recordResult(id: string, result: Record<string, unknown>) {
      const now = new Date().toISOString();
      const tabNames = Array.isArray(result['tabNames']) ? (result['tabNames'] as string[]) : [];
      const { tabNames: _drop, ...kept } = result;
      const sources = await load();
      await save(sources.map(s => (s.id === id
        ? { ...s, lastSyncedAt: now, lastResult: kept, ...(tabNames.length ? { syncedTabs: { ...(s.syncedTabs ?? {}), ...Object.fromEntries(tabNames.map(t => [t, now])) } } : {}) }
        : s)));
    },

    load,
  };
}
