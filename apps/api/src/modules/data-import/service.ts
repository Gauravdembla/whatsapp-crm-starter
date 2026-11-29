import { and, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { importJobs, integrationSettings, jobs, sheetImportSources, sheetImportTabs } from '@aoe/db';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { getGoogleSheetsClient, GoogleSheetsAccessError, loadGoogleSheetsSettings } from '../../lib/google-sheets.js';
import { newId } from '../../lib/ids.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { importFilePath, importsService } from '../imports/service.js';
import type { ImportOptions } from '../imports/schemas.js';
import { parseSpreadsheetId } from './sheet-read.js';
import type { addSourceBody, patchSourceBody, queueBody, sourceDto, sheetImportDto, tabDto } from './schemas.js';

export type SourceRow = typeof sheetImportSources.$inferSelect;
type SourceDto = z.infer<typeof sourceDto>;
type TabDto = z.infer<typeof tabDto>;
type SheetImportDto = z.infer<typeof sheetImportDto>;

export const QUEUE_SETTINGS_KEY = 'data_import_queue';
const TABS_CACHE_MS = 5 * 60_000;
/** Statuses of a sheet import that is still in the pipeline. */
export const ACTIVE_IMPORT_STATUSES = ['reading', 'uploaded', 'mapped', 'checking', 'checked', 'queued', 'running'] as const;
const WAITING_TO_READ = 'reading';

const userId = (req: FastifyRequest) => (req.auth?.kind === 'user' ? req.auth.id : null);

export function dataImportService(app: FastifyInstance) {
  const db = app.db;
  const imports = importsService(app);

  const shareMessage = async () => `Share the sheet with ${(await loadGoogleSheetsSettings(app)).config.clientEmail ?? 'the CRM\'s Google account'} (Viewer is enough), then try again`;
  const accessError = async (e: unknown) => {
    if (!(e instanceof GoogleSheetsAccessError)) throw e;
    throw badRequest(await shareMessage(), { code: 'share_required', clientEmail: (await loadGoogleSheetsSettings(app)).config.clientEmail ?? null });
  };

  async function lastImportAt(ids: string[]): Promise<Map<string, Date>> {
    if (!ids.length) return new Map();
    const r = await db.execute(sql`select sheet_source_id as id, max(created_at) as at from import_jobs where sheet_source_id = any(${sql.param(ids)}::uuid[]) group by 1`);
    return new Map((r.rows as { id: string; at: string }[]).map((x) => [x.id, new Date(x.at)]));
  }

  const toDto = (s: SourceRow, lastImport: Date | null): SourceDto => ({
    id: s.id, label: s.label, title: s.title, spreadsheetId: s.spreadsheetId, url: s.url, notes: s.notes,
    tabCount: s.tabsCache?.length ?? null, hasSavedMapping: !!s.savedMapping, savedMapping: s.savedMapping, savedOptions: s.savedOptions as ImportOptions | null, savedConstants: s.savedConstants,
    lastUsedAt: s.lastUsedAt, lastImportAt: lastImport, createdAt: s.createdAt,
  });

  async function getRow(id: string): Promise<SourceRow> {
    const [r] = await db.select().from(sheetImportSources).where(eq(sheetImportSources.id, id)).limit(1);
    if (!r) throw notFound('Sheet');
    return r;
  }

  async function refreshTabs(row: SourceRow): Promise<SourceRow> {
    const client = await getGoogleSheetsClient(app);
    const info = await client.getSpreadsheet(row.spreadsheetId).catch(accessError);
    const [updated] = await db.update(sheetImportSources).set({ title: info.title, tabsCache: info.tabs, tabsCachedAt: new Date() }).where(eq(sheetImportSources.id, row.id)).returning();
    return updated!;
  }

  async function add(body: z.infer<typeof addSourceBody>, req: FastifyRequest): Promise<SourceDto> {
    const spreadsheetId = parseSpreadsheetId(body.url);
    const [dup] = await db.select({ id: sheetImportSources.id, label: sheetImportSources.label }).from(sheetImportSources).where(eq(sheetImportSources.spreadsheetId, spreadsheetId)).limit(1);
    if (dup) throw conflict('source_exists', `This sheet is already added as "${dup.label}"`, { sourceId: dup.id });
    const client = await getGoogleSheetsClient(app);
    const info = await client.getSpreadsheet(spreadsheetId).catch(accessError);
    const [row] = await db.insert(sheetImportSources).values({
      id: newId(), label: body.label, spreadsheetId, url: body.url.startsWith('http') ? body.url : null, title: info.title, notes: body.notes ?? null,
      tabsCache: info.tabs, tabsCachedAt: new Date(), createdBy: userId(req),
    }).returning();
    await audit(db, req, { action: 'data_import.source.add', entityType: 'sheet_import_source', entityId: row!.id, changes: { after: { label: body.label, spreadsheetId, tabs: info.tabs.length } } });
    return toDto(row!, null);
  }

  async function list(q: { cursor?: string | undefined; limit: number; q?: string | undefined }) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const after = c ? or(lt(sheetImportSources.createdAt, new Date(c.t)), and(eq(sheetImportSources.createdAt, new Date(c.t)), lt(sheetImportSources.id, c.i))) : undefined;
    const search = q.q ? or(ilike(sheetImportSources.label, `%${q.q}%`), ilike(sheetImportSources.title, `%${q.q}%`)) : undefined;
    const rows = await db.select().from(sheetImportSources).where(and(after, search)).orderBy(desc(sheetImportSources.createdAt), desc(sheetImportSources.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const lastAt = await lastImportAt(page.map((r) => r.id));
    return { data: page.map((r) => toDto(r, lastAt.get(r.id) ?? null)), pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  async function get(id: string): Promise<SourceDto> {
    const row = await getRow(id);
    return toDto(row, (await lastImportAt([id])).get(id) ?? null);
  }

  async function patch(id: string, body: z.infer<typeof patchSourceBody>, req: FastifyRequest): Promise<SourceDto> {
    await getRow(id);
    const set: Partial<typeof sheetImportSources.$inferInsert> = {};
    if (body.label !== undefined) set.label = body.label;
    if (body.notes !== undefined) set.notes = body.notes;
    if (body.clearSavedMapping) { set.savedMapping = null; set.savedOptions = null; set.savedConstants = null; }
    const [row] = Object.keys(set).length ? await db.update(sheetImportSources).set(set).where(eq(sheetImportSources.id, id)).returning() : [await getRow(id)];
    await audit(db, req, { action: 'data_import.source.update', entityType: 'sheet_import_source', entityId: id, changes: { after: body } });
    return toDto(row!, (await lastImportAt([id])).get(id) ?? null);
  }

  async function remove(id: string, req: FastifyRequest) {
    const row = await getRow(id);
    const [used] = await db.select({ id: importJobs.id }).from(importJobs).where(eq(importJobs.sheetSourceId, id)).limit(1);
    if (used) throw conflict('source_in_use', 'This sheet has imports in its history, so it stays. Rename it or add a note instead.');
    await db.delete(sheetImportSources).where(eq(sheetImportSources.id, id));
    await audit(db, req, { action: 'data_import.source.remove', entityType: 'sheet_import_source', entityId: id, changes: { before: { label: row.label, spreadsheetId: row.spreadsheetId } } });
    return { ok: true };
  }

  /** The live tab list (cached for a few minutes) joined with each tab's row log and any import still in the pipeline. */
  async function tabs(id: string, refresh: boolean): Promise<{ tabs: TabDto[]; cachedAt: Date | null; clientEmail: string | null }> {
    let row = await getRow(id);
    const stale = !row.tabsCachedAt || Date.now() - row.tabsCachedAt.getTime() > TABS_CACHE_MS;
    if (refresh || stale || !row.tabsCache) row = await refreshTabs(row);
    const logs = await db.select().from(sheetImportTabs).where(eq(sheetImportTabs.sourceId, id));
    const byTab = new Map(logs.map((l) => [l.tab, l]));
    const active = await db.select({ id: importJobs.id, tab: importJobs.sheetTab, status: importJobs.status }).from(importJobs)
      .where(and(eq(importJobs.sheetSourceId, id), inArray(importJobs.status, [...ACTIVE_IMPORT_STATUSES])));
    const activeByTab = new Map(active.map((a) => [a.tab, a]));
    const lastAt = new Map<string, Date>();
    for (const l of logs) {
      if (!l.lastImportJobId) continue;
      const [j] = await db.select({ finishedAt: importJobs.finishedAt, createdAt: importJobs.createdAt }).from(importJobs).where(eq(importJobs.id, l.lastImportJobId)).limit(1);
      if (j) lastAt.set(l.tab, j.finishedAt ?? j.createdAt);
    }
    const out: TabDto[] = (row.tabsCache ?? []).map((t) => {
      const log = byTab.get(t.title);
      return {
        tab: t.title, gridRows: t.rowCount, headerRow: log?.headerRow ?? null, lastRow: log?.lastRow ?? 0,
        lastImportAt: lastAt.get(t.title) ?? null, lastImportJobId: log?.lastImportJobId ?? null, activeImportId: activeByTab.get(t.title)?.id ?? null, activeImportStatus: activeByTab.get(t.title)?.status ?? null,
      };
    });
    return { tabs: out, cachedAt: row.tabsCachedAt, clientEmail: (await loadGoogleSheetsSettings(app)).config.clientEmail ?? null };
  }

  /** One import per tab, each its own tracked job on the single-worker queue, so tabs are read one after another. */
  async function queue(body: z.infer<typeof queueBody>, req: FastifyRequest) {
    const items = [...body.items];
    for (const sourceId of body.sourceIds) {
      const t = await tabs(sourceId, false);
      for (const tab of t.tabs) if (!tab.activeImportId) items.push({ sourceId, tab: tab.tab });
    }
    const queued: { importId: string; sourceId: string; tab: string }[] = [];
    const skipped: { sourceId: string; tab: string; reason: string }[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const key = `${item.sourceId}:${item.tab}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const source = await getRow(item.sourceId);
      const [active] = await db.select({ id: importJobs.id, status: importJobs.status }).from(importJobs)
        .where(and(eq(importJobs.sheetSourceId, item.sourceId), eq(importJobs.sheetTab, item.tab), inArray(importJobs.status, [...ACTIVE_IMPORT_STATUSES]))).limit(1);
      if (active) { skipped.push({ sourceId: item.sourceId, tab: item.tab, reason: `Already in the queue (${active.status})` }); continue; }
      const id = newId();
      await db.insert(importJobs).values({
        id, filePath: importFilePath(app, id), originalFilename: `${source.label} / ${item.tab}`, headers: [], sampleRows: [], status: WAITING_TO_READ,
        sourceKind: 'sheet', sheetSourceId: item.sourceId, sheetTab: item.tab, headerRow: item.headerRow ?? null, fromRow: item.startRow ?? null, autoApply: body.autoApply,
        createdBy: userId(req),
      });
      const jobId = await enqueueTrackedJob(app, QUEUES.dataImportRun, { importId: id, actor: req.auth }, { createdBy: userId(req), singletonKey: `data-import:${item.sourceId}:${item.tab}` });
      await db.update(importJobs).set({ jobId }).where(eq(importJobs.id, id));
      queued.push({ importId: id, sourceId: item.sourceId, tab: item.tab });
    }
    if (queued.length) await audit(db, req, { action: 'data_import.queue', entityType: 'sheet_import_source', entityId: queued[0]!.sourceId, changes: { after: { queued: queued.length, skipped: skipped.length, autoApply: body.autoApply } } });
    return { queued, skipped };
  }

  async function sheetImportDtoOf(imp: typeof importJobs.$inferSelect): Promise<SheetImportDto> {
    const base = await imports.get(imp.id);
    const [source] = imp.sheetSourceId ? await db.select({ label: sheetImportSources.label }).from(sheetImportSources).where(eq(sheetImportSources.id, imp.sheetSourceId)).limit(1) : [];
    const [log] = imp.sheetSourceId && imp.sheetTab ? await db.select().from(sheetImportTabs).where(and(eq(sheetImportTabs.sourceId, imp.sheetSourceId), eq(sheetImportTabs.tab, imp.sheetTab))).limit(1) : [];
    const headers = imp.headers.filter((h) => h !== '__sheet_row');
    const headerChanged = !!log && headers.length > 0 && JSON.stringify(log.header) !== JSON.stringify(headers);
    let queuePosition: number | null = null;
    if (imp.status === WAITING_TO_READ) {
      const [{ n }] = (await db.select({ n: sql<number>`count(*)::int` }).from(importJobs).where(and(eq(importJobs.sourceKind, 'sheet'), eq(importJobs.status, WAITING_TO_READ), lt(importJobs.createdAt, imp.createdAt)))) as [{ n: number }];
      queuePosition = n;
    }
    return { ...base, sourceLabel: source?.label ?? null, headerChanged, queuePosition };
  }

  async function getImport(id: string): Promise<SheetImportDto> {
    const [imp] = await db.select().from(importJobs).where(eq(importJobs.id, id)).limit(1);
    if (!imp || imp.sourceKind !== 'sheet') throw notFound('Sheet import');
    return sheetImportDtoOf(imp);
  }

  async function listImports(q: { cursor?: string | undefined; limit: number; sourceId?: string | undefined; tab?: string | undefined; active?: boolean | undefined }) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const after = c ? or(lt(importJobs.createdAt, new Date(c.t)), and(eq(importJobs.createdAt, new Date(c.t)), lt(importJobs.id, c.i))) : undefined;
    const where = and(
      eq(importJobs.sourceKind, 'sheet'), after,
      q.sourceId ? eq(importJobs.sheetSourceId, q.sourceId) : undefined,
      q.tab ? eq(importJobs.sheetTab, q.tab) : undefined,
      q.active === undefined ? undefined : q.active ? inArray(importJobs.status, [...ACTIVE_IMPORT_STATUSES]) : sql`${importJobs.status} <> all(${sql.param([...ACTIVE_IMPORT_STATUSES])}::text[])`,
    );
    const rows = await db.select().from(importJobs).where(where).orderBy(desc(importJobs.createdAt), desc(importJobs.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const data: SheetImportDto[] = [];
    for (const r of page) data.push(await sheetImportDtoOf(r));
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  /** Only an import that has not been read yet can leave the queue; later ones are cancelled through the job. */
  async function dequeue(id: string, req: FastifyRequest) {
    const [imp] = await db.select().from(importJobs).where(eq(importJobs.id, id)).limit(1);
    if (!imp || imp.sourceKind !== 'sheet') throw notFound('Sheet import');
    if (imp.status !== WAITING_TO_READ) throw conflict('import_started', `This import is ${imp.status}; cancel its job from the Jobs page instead`);
    if (imp.jobId) {
      await db.update(jobs).set({ status: 'cancelled', finishedAt: new Date() }).where(and(eq(jobs.id, imp.jobId), eq(jobs.status, 'queued')));
      await app.boss.cancel(QUEUES.dataImportRun, imp.jobId).catch(() => {});
    }
    await db.update(importJobs).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(importJobs.id, id));
    await audit(db, req, { action: 'data_import.dequeue', entityType: 'import', entityId: id });
    return { ok: true };
  }

  /** Stops an unfinished import wherever it is: a waiting one leaves the queue, a running job is told to stop, a checked one is dropped. Nothing written stays unwritten. */
  async function cancel(id: string, req: FastifyRequest) {
    const [imp] = await db.select().from(importJobs).where(eq(importJobs.id, id)).limit(1);
    if (!imp || (imp.sourceKind !== 'sheet' && imp.sourceKind !== 'paste')) throw notFound('Import');
    if (!(ACTIVE_IMPORT_STATUSES as readonly string[]).includes(imp.status)) throw conflict('import_finished', `This import is already ${imp.status}`);
    if (imp.status === 'running') throw conflict('import_running', 'Leads are being written right now; it stops at the next chunk once you cancel its job on the Jobs page');
    if (imp.jobId) {
      await db.update(jobs).set({ status: 'cancelled', finishedAt: new Date() }).where(and(eq(jobs.id, imp.jobId), inArray(jobs.status, ['queued', 'running'])));
      await app.boss.cancel(QUEUES.dataImportRun, imp.jobId).catch(() => {});
    }
    await db.update(importJobs).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(importJobs.id, id));
    await audit(db, req, { action: 'data_import.cancel', entityType: 'import', entityId: id, changes: { before: { status: imp.status } } });
    return { ok: true };
  }

  async function isPaused(): Promise<boolean> {
    const [row] = await db.select({ config: integrationSettings.config }).from(integrationSettings).where(eq(integrationSettings.key, QUEUE_SETTINGS_KEY)).limit(1);
    return !!(row?.config as { paused?: boolean } | undefined)?.paused;
  }

  async function setPaused(paused: boolean, req: FastifyRequest) {
    await db.insert(integrationSettings).values({ key: QUEUE_SETTINGS_KEY, config: { paused } })
      .onConflictDoUpdate({ target: integrationSettings.key, set: { config: { paused }, updatedAt: new Date() } });
    await audit(db, req, { action: paused ? 'data_import.queue.pause' : 'data_import.queue.resume', entityType: 'integration_settings', entityId: QUEUE_SETTINGS_KEY });
    return queueState();
  }

  async function queueState() {
    const [{ waiting, running }] = (await db.select({
      waiting: sql<number>`count(*) filter (where ${importJobs.status} = ${WAITING_TO_READ})::int`,
      running: sql<number>`count(*) filter (where ${importJobs.status} in ('checking', 'running'))::int`,
    }).from(importJobs).where(and(eq(importJobs.sourceKind, 'sheet'), isNull(importJobs.finishedAt)))) as [{ waiting: number; running: number }];
    return { paused: await isPaused(), waiting, running };
  }

  return { add, list, get, patch, remove, tabs, queue, getImport, listImports, dequeue, cancel, isPaused, setPaused, queueState, getRow };
}
