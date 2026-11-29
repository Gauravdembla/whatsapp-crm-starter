import { unlink } from 'node:fs/promises';
import { and, isNotNull, lt, sql, eq } from 'drizzle-orm';
import { exports as exportsTable } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { applyCountsDisplay } from '../modules/payments/display.js';

/** Marks succeeded exports past `expires_at` as expired and removes their files. Returns how many were expired. */
export async function expireExports(app: FastifyInstance): Promise<number> {
  const rows = await app.db.select({ id: exportsTable.id, filePath: exportsTable.filePath }).from(exportsTable)
    .where(and(eq(exportsTable.status, 'succeeded'), isNotNull(exportsTable.expiresAt), lt(exportsTable.expiresAt, new Date())));
  for (const r of rows) {
    if (r.filePath) await unlink(r.filePath).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') app.log.warn({ err, exportId: r.id }, 'export file cleanup failed'); });
    await app.db.update(exportsTable).set({ status: 'failed', error: 'expired', filePath: null }).where(eq(exportsTable.id, r.id));
  }
  return rows.length;
}

/** Raw webhooks are already turned into message records; the owner (25 Oct 2026) keeps them 7 days, not 30 (11 GB at 30 days). */
export const WEBHOOK_INBOX_KEEP_DAYS = 7;
const CHUNK = 5_000;
const PRUNE_BUDGET_MS = 40 * 60_000;

/** The highest id received before `cutoff`. Ids grow with time and received_at has no index, so a search on the primary key. */
async function lastIdBefore(app: FastifyInstance, cutoff: Date): Promise<number | null> {
  const [b] = (await app.db.execute(sql`select min(id)::bigint as lo, max(id)::bigint as hi from webhook_inbox`)).rows as { lo: string | null; hi: string | null }[];
  if (!b?.lo || !b.hi) return null;
  let lo = Number(b.lo), hi = Number(b.hi), found: number | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const [r] = (await app.db.execute(sql`select id, received_at from webhook_inbox where id >= ${mid} order by id limit 1`)).rows as { id: string; received_at: Date | string }[];
    if (!r) { hi = mid - 1; continue; }
    if (new Date(r.received_at) < cutoff) { found = Number(r.id); lo = Number(r.id) + 1; } else hi = mid - 1;
  }
  return found;
}

/** Deletes processed raw webhooks older than `keepDays`, 5,000 at a time, for at most 40 minutes a night. Returns how many went. */
export async function pruneWebhookInbox(app: FastifyInstance, keepDays = WEBHOOK_INBOX_KEEP_DAYS, budgetMs = PRUNE_BUDGET_MS): Promise<number> {
  const upTo = await lastIdBefore(app, new Date(Date.now() - keepDays * 86_400_000));
  if (upTo === null) return 0;
  const started = Date.now();
  let total = 0;
  for (;;) {
    const r = await app.db.execute(sql`delete from webhook_inbox where id in (
      select id from webhook_inbox where id <= ${upTo} and processed_at is not null order by id limit ${CHUNK})`);
    const n = r.rowCount ?? 0;
    total += n;
    if (n < CHUNK || Date.now() - started > budgetMs) break;
  }
  return total;
}

registerJob({
  queue: QUEUES.countsRefresh,
  options: { policy: 'singleton' },
  cron: { expression: '* * * * *' },
  async handler(app) {
    await app.db.execute(sql`
      insert into contact_counts (lifecycle, count, updated_at)
      select lifecycle::text, count(*), now() from contacts where deleted_at is null group by lifecycle
      on conflict (lifecycle) do update set count = excluded.count, updated_at = now()`);
    await applyCountsDisplay(app);
  },
});

registerJob({
  queue: QUEUES.maintenanceNightly,
  options: { policy: 'singleton', retryLimit: 1 },
  cron: { expression: '30 2 * * *', tz: 'Asia/Kolkata' },
  async handler(app) {
    const pruned = await pruneWebhookInbox(app);
    await expireExports(app);
    await app.db.execute(sql`analyze contacts`);
    if (pruned) await app.db.execute(sql`analyze webhook_inbox`);
    app.log.info({ webhookInboxPruned: pruned }, 'maintenance.nightly done');
  },
});
