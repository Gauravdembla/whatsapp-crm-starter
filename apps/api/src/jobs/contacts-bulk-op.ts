import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { audit } from '../lib/audit.js';
import { isJobCancelled, jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import type { BulkJobParams } from '../modules/bulk/service.js';
import { countContacts } from '../modules/contacts/counts.js';
import { iterateTargetIds, resolveTarget } from '../modules/contacts/service.js';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { prepareBulkOp } from './bulk-ops.js';

export const BULK_CHUNK = 5_000;
/** Above this many changed rows the planner statistics are stale enough to be worth refreshing right away. */
export const ANALYZE_ABOVE = 50_000;

export type BulkJobData = BulkJobParams & { jobId: string };
export interface BulkResult extends Record<string, unknown> { processed: number; changed: number; cancelled: boolean }

const targetSummary = (t: BulkJobParams['target']) => ('ids' in t ? { ids: t.ids.length } : { where: t.where });

/** Streams the target in 5k-id chunks, each applied in its own transaction; stops at the next chunk once the job is cancelled. */
export async function executeBulkOp(app: FastifyInstance, data: BulkJobData): Promise<BulkResult> {
  const resolver = await customFieldRegistry(app).load();
  const predicate = resolveTarget(data.target, resolver);
  const op = await prepareBulkOp(app, data, resolver);
  const total = 'ids' in data.target ? data.target.ids.length : (await countContacts(app.db, { mode: 'estimate', where: predicate })).count ?? 0;
  const withActivities = data.op !== 'edit' || total <= app.config.ACTIVITY_BULK_THRESHOLD;
  let processed = 0, changed = 0, cancelled = false;
  for await (const ids of iterateTargetIds(app.db, predicate, BULK_CHUNK)) {
    if (await isJobCancelled(app.db, data.jobId)) { cancelled = true; break; }
    changed += await app.db.transaction(tx => op.apply(tx, ids, withActivities));
    processed += ids.length;
    await jobProgress(app.db, data.jobId, processed, 0, Math.max(total, processed));
  }
  if (changed > ANALYZE_ABOVE) await app.db.execute(sql`analyze contacts`);
  const { op: _op, target, actor, jobId: _j, ...args } = data;
  await audit(app.db, { auth: actor }, { action: `contacts.bulk.${data.op}`, entityType: 'contact', jobId: data.jobId, changes: { target: targetSummary(target), ...args, processed, changed, cancelled, withActivities } });
  return { processed, changed, cancelled };
}

export async function runBulkOp(app: FastifyInstance, data: BulkJobData): Promise<BulkResult | null> {
  if (await isJobCancelled(app.db, data.jobId)) return null;
  await jobStarted(app.db, data.jobId);
  try {
    const result = await executeBulkOp(app, data);
    if (!result.cancelled) await jobDone(app.db, data.jobId, result);
    return result;
  } catch (err) {
    await jobFailed(app.db, data.jobId, (err as Error).message);
    throw err;
  }
}

registerJob<BulkJobData>({
  queue: QUEUES.contactsBulkOp, options: { retryLimit: 0, expireInSeconds: 6 * 3600 },
  async handler(app, jobs) { for (const j of jobs) await runBulkOp(app, j.data); },
});
