import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { batchRuns, batches } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS, sendJob } from '../lib/messaging-queues.js';
import { enqueueTrackedJob, jobStarted, jobProgress, jobDone, jobFailed } from '../lib/jobs.js';
import { loadTmcSettings } from '../modules/tmc/settings.js';
import { getSheetWriter } from '../modules/batches/sheets.js';
import { toLegacyDigits } from '@aoe/normaliser';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { audienceSegments, type AudienceSql } from '../modules/audience/build.js';
import { markUsed, notInRun, pickChunk } from '../modules/audience/reserve.js';
import { audienceDefinition, type AudienceDefinition } from '../modules/audience/schemas.js';

const CHUNK = 10_000;
/**
 * A chunk shorter than requested means rows were locked by a concurrent reserver, not that the
 * audience ran out — `SKIP LOCKED` hides them. Only repeated empty chunks mean exhaustion.
 */
const EMPTY_RETRIES = 2;
const RETRY_PAUSE_MS = 250;

export type RunRow = typeof batchRuns.$inferSelect;

/** Legacy `{count, batchSize}` runs are the audience `{ include: { allFresh: true }, limit: count }`. */
export function runAudience(run: Pick<RunRow, 'audience' | 'requestedCount'>) {
  const parsed = audienceDefinition.safeParse(run.audience ?? { include: { allFresh: true }, limit: run.requestedCount });
  if (!parsed.success) throw new Error(`batch run audience is invalid: ${parsed.error.message}`);
  return parsed.data;
}

/** Moves up to `n` contacts of the audience into the batch, recording usage in one transaction. */
async function reserveChunk(app: FastifyInstance, q: AudienceSql, runId: string, batchId: string, label: string, n: number, already: SQL | null): Promise<number> {
  return app.db.transaction(async (tx) => {
    const r = await tx.execute(sql`
      with picked as (${pickChunk(q, n, { notAlready: already })}),
      ${markUsed(sql`${label}`, { kind: 'whatsapp_export' })}
      insert into batch_members (batch_id, contact_id, phone_e164, name, email)
      select ${batchId}, id, phone_e164, name, email from picked on conflict do nothing returning phone_e164`);
    return r.rows.length;
  });
}

type BatchRow = typeof batches.$inferSelect;

/**
 * Fills the batches in order from the audience's segments. Quotas are drawn in order and each one's share is tracked
 * across batches, so a 10k/20k split stays a 10k/20k split however the batches happen to fall. `base` is what the
 * run already holds, for the progress count.
 */
export async function fillBatches(app: FastifyInstance, run: Pick<RunRow, 'id' | 'batchSize' | 'jobId'>, rows: BatchRow[], audience: AudienceDefinition, requested: number, base: number): Promise<number> {
  const segments = audienceSegments(audience, await customFieldRegistry(app).load());
  // A segment that skips the recently messaged no longer matches the rows it has just stamped, so
  // the anti-join against this run's members (costly near the end of a 90k run) is only for the rest.
  const notMine = notInRun(run.id);
  let reserved = 0, seg = 0, segTaken = 0, empty = 0;
  for (const b of rows) {
    if (seg >= segments.length) break;
    let need = Math.min(run.batchSize, requested - reserved) - b.memberCount;
    let got = b.memberCount;
    while (need > 0 && seg < segments.length) {
      const s = segments[seg]!;
      const room = s.cap === null ? need : Math.min(need, s.cap - segTaken);
      if (room <= 0) { seg++; segTaken = 0; empty = 0; continue; }
      const k = await reserveChunk(app, s.q, run.id, b.id, b.label, Math.min(CHUNK, room), s.selfExcluding ? null : notMine);
      got += k; need -= k; reserved += k; segTaken += k;
      await app.db.update(batches).set({ memberCount: got }).where(eq(batches.id, b.id));
      await app.db.update(batchRuns).set({ reservedCount: base + reserved }).where(eq(batchRuns.id, run.id));
      if (run.jobId) await jobProgress(app.db, run.jobId, reserved, 0, requested);
      if (k > 0) { empty = 0; continue; }
      // A short chunk means contention; twice empty means this source is spent, so move to the next.
      if (++empty >= EMPTY_RETRIES) { seg++; segTaken = 0; empty = 0; continue; }
      await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
    }
    if (reserved >= requested) break;
  }
  return reserved;
}

export async function reserveRun(app: FastifyInstance, runId: string): Promise<{ reserved: number; batches: number }> {
  const [run] = await app.db.select().from(batchRuns).where(eq(batchRuns.id, runId)).limit(1);
  if (!run) throw new Error(`batch run ${runId} not found`);
  if (run.status !== 'reserving') {
    // A retry after the run reached `ready` (worker restart, expiry) must still hand over the export.
    if (run.status === 'ready' && run.error === null) await dispatchSheetExport(app, run);
    return { reserved: run.reservedCount, batches: 0 };
  }
  const rows = await app.db.select().from(batches).where(eq(batches.runId, runId)).orderBy(asc(batches.seq));
  const requested = run.requestedCount ?? rows.length * run.batchSize;
  const reserved = await fillBatches(app, run, rows, runAudience(run), requested, 0);
  const dropped = await app.db.delete(batches).where(sql`${batches.runId} = ${runId} and ${batches.memberCount} = 0`).returning({ id: batches.id });
  // Counted from the batches, so a run resumed after a restart reports its whole size and not
  // merely what this pass added.
  await app.db.execute(sql`
    update batch_runs r set status = 'ready', completed_at = now(),
      reserved_count = (select coalesce(sum(b.member_count), 0)::int from batches b where b.run_id = r.id)
    where r.id = ${runId}`);
  await dispatchSheetExport(app, run);
  return { reserved, batches: rows.length - dropped.length };
}

/** the owner (14 Oct 2026): the rows also go to tmc campaign_data, once the switch in Settings is on; a tracked job, so it shows on the Jobs page. */
export async function uploadToTmcIfOn(app: FastifyInstance, runId: string, batchIds: string[] | null): Promise<string | null> {
  if (!(await loadTmcSettings(app)).enabled) return null;
  return enqueueTrackedJob(app, QUEUES.batchTmcUpload, { runId, batchIds }, { createdBy: null, total: batchIds?.length ?? null });
}

/** Idempotent: the stately queue and singleton key keep a repeat call from queueing a second export. */
async function dispatchSheetExport(app: FastifyInstance, run: Pick<RunRow, 'id' | 'exportTarget'>): Promise<void> {
  if (run.exportTarget !== 'sheet') return;
  await sendJob(app, QUEUES.batchExport, { runId: run.id, target: 'sheet' }, { singletonKey: `export:${run.id}` });
}

registerJob<{ jobId?: string; runId: string }>({
  queue: QUEUES.batchReserve, options: MESSAGING_QUEUE_OPTIONS[QUEUES.batchReserve],
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, runId } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const r = await reserveRun(app, runId);
        if (jobId) await jobDone(app.db, jobId, r);
      } catch (err) {
        await app.db.update(batchRuns).set({ status: 'failed', error: (err as Error).message }).where(eq(batchRuns.id, runId));
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
        throw err;
      }
    }
  },
});

/** Sheet export: one tab per run label with Batch / Name / Mobile (legacy digits) rows, appended in 50k-row requests. */
export async function exportRunToSheet(app: FastifyInstance, runId: string): Promise<{ rows: number; url: string } | null> {
  const [run] = await app.db.select().from(batchRuns).where(eq(batchRuns.id, runId)).limit(1);
  if (!run) return null;
  await app.db.update(batchRuns).set({ status: 'exporting' }).where(eq(batchRuns.id, run.id));
  try {
    const writer = await getSheetWriter(app);
    const rows = await app.db.execute(sql`select b.label, m.name, m.phone_e164 from batch_members m join batches b on b.id = m.batch_id where b.run_id = ${run.id} order by b.seq, m.phone_e164`);
    const data = (rows.rows as { label: string; name: string | null; phone_e164: string }[]).map((r) => [r.label, r.name ?? '', toLegacyDigits(r.phone_e164)]);
    // The tab is named as the batches are: a run made today for tomorrow's send (suffix 28-09-2026)
    // lands in tab 28-09-2026, not in today's.
    const tab = run.sheetTab ?? run.labelSuffix?.trim() ?? run.runLabel ?? `Batches-${run.id.slice(0, 8)}`;
    const out = await writer.appendRows(run.sheetSpreadsheetId, tab, data, ['Batch', 'Name', 'Mobile']);
    await app.db.update(batchRuns).set({ status: 'exported', sheetSpreadsheetId: out.spreadsheetId, sheetTab: tab, error: null }).where(eq(batchRuns.id, run.id));
    await uploadToTmcIfOn(app, run.id, null);
    return { rows: data.length, url: out.url };
  } catch (err) {
    await app.db.update(batchRuns).set({ status: 'ready', error: (err as Error).message }).where(eq(batchRuns.id, run.id));
    app.log.warn({ err, runId: run.id }, 'batch.export sheet failed');
    return null;
  }
}

registerJob<{ runId: string; target: 'sheet' }>({
  queue: QUEUES.batchExport, options: MESSAGING_QUEUE_OPTIONS[QUEUES.batchExport],
  async handler(app, jobs) { for (const j of jobs) await exportRunToSheet(app, j.data.runId); },
});
