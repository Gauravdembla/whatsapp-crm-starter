import { asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { batchRuns, batches } from '@aoe/db';
import { batchLabel, isLeadSourceGroup, leadSourceLabel } from '@aoe/shared';
import { toLegacyDigits } from '@aoe/normaliser';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { fillBatches, runAudience, uploadToTmcIfOn, type RunRow } from '../../jobs/batch-reserve.js';
import { audienceDefinition, audienceInclude } from '../audience/schemas.js';
import { getSheetWriter } from './sheets.js';

const MAX_ADD = 50_000;
/** The suggestion spreads what is missing over the run's biggest data sets. */
const SUGGESTED_SETS = 6;
/** Runs being topped up right now, so a second press is refused instead of adding twice. */
const adding = new Set<string>();

export interface AddQuota { source: string; count: number }

async function getRun(app: FastifyInstance, runId: string): Promise<RunRow> {
  const [run] = await app.db.select().from(batchRuns).where(eq(batchRuns.id, runId)).limit(1);
  if (!run) throw notFound('Run');
  return run;
}

/**
 * What a run is short of, in whole batches, and the data sets it took most from (the owner, 7 Oct 2026: the run came up
 * 12,515 short and he wanted them added to the same sheet tab).
 */
export async function addSuggestion(app: FastifyInstance, runId: string) {
  const run = await getRun(app, runId);
  const missing = Math.max(0, (run.requestedCount ?? 0) - run.reservedCount);
  const count = Math.floor(missing / run.batchSize) * run.batchSize;
  const sets = (runAudience(run).include.leadSourceQuotas ?? []).filter((q) => !isLeadSourceGroup(q.source) && q.limit > 0)
    .sort((a, b) => b.limit - a.limit).slice(0, SUGGESTED_SETS);
  const share = sets.length ? Math.floor(count / sets.length) : 0;
  return {
    requested: run.requestedCount, reserved: run.reservedCount, missing, count, batchSize: run.batchSize,
    sources: sets.map((q, i) => ({ source: q.source, label: leadSourceLabel(q.source), count: i === 0 ? count - share * (sets.length - 1) : share })),
  };
}

/** Adds people to a finished run as new batches after its last one, written below its rows in the sheet. */
export async function addToRun(app: FastifyInstance, runId: string, quotas: AddQuota[], req: FastifyRequest | null) {
  if (adding.has(runId)) throw conflict('add_running', 'People are already being added to this run. Wait a minute and refresh the page.');
  adding.add(runId);
  try { return await add(app, runId, quotas.filter((q) => q.count > 0), req); } finally { adding.delete(runId); }
}

/** The run's label ending (e.g. AOEWEB), read from its last batch so the new names continue the same series. */
function labelEnd(run: RunRow, last: { seq: number; label: string }): string | null {
  const stem = batchLabel(run.labelPrefix, last.seq, run.labelSuffix, null);
  if (last.label === stem) return null;
  if (!last.label.startsWith(`${stem}-`)) throw conflict('labels_unknown', `This run's batch names (${last.label}) do not follow the usual pattern, so new batches cannot continue them.`);
  return last.label.slice(stem.length + 1);
}

async function add(app: FastifyInstance, runId: string, quotas: AddQuota[], req: FastifyRequest | null) {
  const run = await getRun(app, runId);
  if (run.status !== 'ready' && run.status !== 'exported') throw conflict('run_busy', 'Wait until this run has finished reserving and writing to the sheet.');
  const total = quotas.reduce((t, q) => t + q.count, 0);
  if (total < 1 || total > MAX_ADD) throw badRequest(`Add between 1 and ${MAX_ADD.toLocaleString('en-IN')} people`);
  const [last] = await app.db.select().from(batches).where(eq(batches.runId, runId)).orderBy(sql`${batches.seq} desc`).limit(1);
  if (!last) throw conflict('run_empty', 'This run has no batches to continue from.');
  const end = labelEnd(run, last);
  const fresh = Array.from({ length: Math.ceil(total / run.batchSize) }, (_, i) => ({ id: newId(), runId, seq: last.seq + i + 1, label: batchLabel(run.labelPrefix, last.seq + i + 1, run.labelSuffix, end) }));
  const taken = await app.db.select({ label: batches.label }).from(batches).where(inArray(batches.label, fresh.map((f) => f.label)));
  if (taken.length) throw conflict('batch_label_exists', `The batch name ${taken[0]!.label} is already used by another run.`);
  await app.db.insert(batches).values(fresh);
  const base = runAudience(run);
  const audience = audienceDefinition.parse({ ...base, include: audienceInclude.parse({ leadSourceQuotas: quotas.map((q) => ({ source: q.source, limit: q.count })) }), limit: total, topUp: false });
  const rows = await app.db.select().from(batches).where(inArray(batches.id, fresh.map((f) => f.id))).orderBy(asc(batches.seq));
  const added = await fillBatches(app, { ...run, jobId: null }, rows, audience, total, run.reservedCount);
  await app.db.delete(batches).where(sql`${batches.runId} = ${runId} and ${batches.seq} > ${last.seq} and ${batches.memberCount} = 0`);
  await app.db.execute(sql`update batch_runs r set reserved_count = (select coalesce(sum(b.member_count), 0)::int from batches b where b.run_id = r.id) where r.id = ${runId}`);
  const kept = await app.db.select({ label: batches.label }).from(batches).where(sql`${batches.runId} = ${runId} and ${batches.seq} > ${last.seq}`).orderBy(asc(batches.seq));
  const sheet = await writeAdded(app, run, last.seq);
  const newBatches = await app.db.select({ id: batches.id }).from(batches).where(sql`${batches.runId} = ${runId} and ${batches.seq} > ${last.seq}`);
  if (newBatches.length) await uploadToTmcIfOn(app, runId, newBatches.map((b) => b.id));
  const out = { added, batches: kept.length, firstLabel: kept[0]?.label ?? null, lastLabel: kept.at(-1)?.label ?? null, ...sheet };
  await audit(app.db, req, { action: 'batch_run.add_people', entityType: 'batch_run', entityId: runId, changes: { after: { quotas, ...out } } });
  return out;
}

/** Only the new batches' rows, below what the tab already holds; a failure is reported, the people stay added. */
async function writeAdded(app: FastifyInstance, run: RunRow, afterSeq: number): Promise<{ sheetRows: number; sheetError: string | null }> {
  if (run.exportTarget !== 'sheet' || !run.sheetTab) return { sheetRows: 0, sheetError: null };
  const r = await app.db.execute(sql`select b.label, m.name, m.phone_e164 from batch_members m join batches b on b.id = m.batch_id
    where b.run_id = ${run.id} and b.seq > ${afterSeq} order by b.seq, m.phone_e164`);
  const data = (r.rows as { label: string; name: string | null; phone_e164: string }[]).map((x) => [x.label, x.name ?? '', toLegacyDigits(x.phone_e164)]);
  if (!data.length) return { sheetRows: 0, sheetError: null };
  try {
    await (await getSheetWriter(app)).appendRows(run.sheetSpreadsheetId, run.sheetTab, data, ['Batch', 'Name', 'Mobile']);
    return { sheetRows: data.length, sheetError: null };
  } catch (err) {
    app.log.warn({ err, runId: run.id }, 'batch_run.add_people sheet write failed');
    return { sheetRows: 0, sheetError: `The people were added to the run but not written to the sheet tab "${run.sheetTab}": ${(err as Error).message.slice(0, 300)}` };
  }
}
