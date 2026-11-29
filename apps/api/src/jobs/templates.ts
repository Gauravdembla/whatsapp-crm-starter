import { and, eq, isNull, sql } from 'drizzle-orm';
import { messageTemplates, whatsappConnections } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES, ensureQueue } from '../plugins/boss.js';
import { providerFor, type MetaTemplate } from '../lib/whatsapp/index.js';
import { parseTemplate } from '../lib/whatsapp/templates.js';
import { newId } from '../lib/ids.js';
import { jobStarted, jobDone, jobFailed } from '../lib/jobs.js';
import { pgArray } from '../lib/sql.js';
import type { FastifyInstance } from 'fastify';

interface SyncParams { jobId?: string; connectionId?: string }

/** A 401/403 from the provider: the token is invalid or the wa.team channel is not active. Trying again does not help. */
const AUTH_FAILURE = /\bHTTP 40[13]\b/;
/** The 6-hourly sync leaves a connection out for this long after such a failure; "Sync templates" always tries. */
const RETRY_AFTER_DAYS = 7;

export interface SyncResult { upserted: number; removed: number; skipped: string | null }

/**
 * Pulls every template of the connection's WABA and upserts the cache; templates missing at Meta are soft-deleted.
 * A connection whose WABA cannot be read (8 Oct 2026: 73 wa.team channels answered 401 every run) is not an error
 * to retry: the reason is kept on the connection, where the Connections page shows it.
 */
export async function syncConnectionTemplates(app: FastifyInstance, connectionId: string): Promise<SyncResult> {
  const [conn] = await app.db.select().from(whatsappConnections).where(and(eq(whatsappConnections.id, connectionId), isNull(whatsappConnections.deletedAt))).limit(1);
  if (!conn) throw new Error(`connection ${connectionId} not found`);
  if (!conn.wabaId) throw new Error(`connection ${conn.name} has no WABA id`);
  let remote: MetaTemplate[];
  try { remote = await providerFor(app, conn).listTemplates(); }
  catch (err) {
    const message = (err as Error).message;
    if (!AUTH_FAILURE.test(message)) throw err;
    const skipped = `Templates could not be read: ${message.replace(/^templates fetch failed: /, '').slice(0, 300)}`;
    await app.db.update(whatsappConnections).set({ templatesSyncError: skipped, templatesSyncFailedAt: new Date() }).where(eq(whatsappConnections.id, connectionId));
    app.log.warn({ connectionId, name: conn.name }, `templates.sync skipped: ${skipped}`);
    return { upserted: 0, removed: 0, skipped };
  }
  const seen: string[] = [];
  for (const t of remote) {
    const p = parseTemplate(t);
    seen.push(t.id);
    await app.db.insert(messageTemplates).values({
      id: newId(), connectionId, metaTemplateId: t.id, name: t.name, language: t.language, category: t.category ?? null, status: t.status,
      components: (t.components ?? []) as unknown[], headerFormat: p.headerFormat, headerText: p.headerText, bodyText: p.bodyText, footerText: p.footerText,
      bodyParamCount: p.bodyParamCount, headerParamCount: p.headerParamCount, paramStyle: p.paramStyle, buttons: p.buttons, syncedAt: new Date(), deletedAt: null,
    }).onConflictDoUpdate({
      target: [messageTemplates.connectionId, messageTemplates.metaTemplateId],
      set: {
        name: t.name, language: t.language, category: t.category ?? null, status: t.status, components: (t.components ?? []) as unknown[],
        headerFormat: p.headerFormat, headerText: p.headerText, bodyText: p.bodyText, footerText: p.footerText, bodyParamCount: p.bodyParamCount,
        headerParamCount: p.headerParamCount, paramStyle: p.paramStyle, buttons: p.buttons, syncedAt: new Date(), deletedAt: null,
      },
    });
  }
  const removed = await app.db.update(messageTemplates).set({ deletedAt: new Date() })
    .where(and(eq(messageTemplates.connectionId, connectionId), isNull(messageTemplates.deletedAt),
      seen.length ? sql`${messageTemplates.metaTemplateId} <> all(${pgArray(seen)}::text[])` : sql`true`)).returning({ id: messageTemplates.id });
  await app.db.update(whatsappConnections).set({ templatesSyncedAt: new Date(), templatesSyncError: null, templatesSyncFailedAt: null }).where(eq(whatsappConnections.id, connectionId));
  return { upserted: remote.length, removed: removed.length, skipped: null };
}

registerJob<SyncParams>({
  queue: QUEUES.templatesSync,
  options: { policy: 'singleton', retryLimit: 2, retryDelay: 30, expireInSeconds: 600 },
  cron: { expression: '15 */6 * * *' },
  async handler(app, jobs) {
    for (const job of jobs) {
      const { jobId, connectionId } = job.data;
      if (!connectionId) {
        const conns = await app.db.select({ id: whatsappConnections.id }).from(whatsappConnections)
          .where(and(isNull(whatsappConnections.deletedAt), sql`${whatsappConnections.wabaId} is not null`, sql`${whatsappConnections.status} <> 'error'`,
            sql`(${whatsappConnections.templatesSyncFailedAt} is null or ${whatsappConnections.templatesSyncFailedAt} < now() - ${sql.raw(String(RETRY_AFTER_DAYS))} * interval '1 day')`));
        await ensureQueue(app.boss, QUEUES.templatesSync);
        for (const c of conns) await app.boss.send(QUEUES.templatesSync, { connectionId: c.id }, { singletonKey: `tpl:${c.id}` });
        continue;
      }
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const r = await syncConnectionTemplates(app, connectionId);
        // A manual "Sync templates" on such a connection shows as failed, with the reason; nothing is retried.
        if (jobId) await (r.skipped ? jobFailed(app.db, jobId, r.skipped) : jobDone(app.db, jobId, { upserted: r.upserted, removed: r.removed }));
      } catch (err) {
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
        throw err;
      }
    }
  },
});

registerJob<{ connectionId?: string }>({
  queue: QUEUES.connectionHealth,
  options: { policy: 'singleton', retryLimit: 1, expireInSeconds: 900 },
  cron: { expression: '45 1 * * *', tz: 'Asia/Kolkata' },
  async handler(app) {
    const conns = await app.db.select().from(whatsappConnections).where(isNull(whatsappConnections.deletedAt));
    for (const c of conns) {
      const r = await providerFor(app, c).getPhoneNumberHealth();
      if (!r.ok) {
        await app.db.update(whatsappConnections).set({ lastError: `${r.error.code}: ${r.error.message}`, lastHealthAt: new Date(), ...(r.error.code === 190 ? { status: 'error' as const } : {}) })
          .where(eq(whatsappConnections.id, c.id));
        continue;
      }
      await app.db.update(whatsappConnections).set({
        qualityRating: r.health.qualityRating ?? null, messagingTier: r.health.messagingTier ?? null, nameStatus: r.health.nameStatus ?? null,
        displayPhone: r.health.displayPhone ?? c.displayPhone, lastHealthAt: new Date(),
      }).where(eq(whatsappConnections.id, c.id));
    }
  },
});
