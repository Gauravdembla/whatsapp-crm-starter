import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { jobs, type Db, type DbTx } from '@aoe/db';
import { newId } from './ids.js';
import { ensureQueue, type QueueName } from '../plugins/boss.js';

/**
 * Creates a user-visible `jobs` row and enqueues the pg-boss job with the same id.
 * Workers use `jobProgress`/`jobDone`/`jobFailed` to report.
 */
export async function enqueueTrackedJob(app: FastifyInstance, queue: QueueName, params: Record<string, unknown>, opts: { createdBy?: string | null; total?: number | null; startAfter?: Date; singletonKey?: string; db?: Db | DbTx } = {}) {
  const id = newId();
  const db = opts.db ?? app.db;
  await db.insert(jobs).values({ id, type: queue, params, createdBy: opts.createdBy ?? null, total: opts.total ?? null });
  await ensureQueue(app.boss, queue);
  await app.boss.send(queue, { jobId: id, ...params }, { id, ...(opts.startAfter ? { startAfter: opts.startAfter } : {}), ...(opts.singletonKey ? { singletonKey: opts.singletonKey } : {}) });
  return id;
}
export const jobStarted = (db: Db, id: string) => db.update(jobs).set({ status: 'running', startedAt: new Date() }).where(eq(jobs.id, id));
export const jobProgress = (db: Db, id: string, processed: number, failed = 0, total?: number) =>
  db.update(jobs).set({ processed, failed, ...(total !== undefined ? { total } : {}) }).where(eq(jobs.id, id));
export const jobDone = (db: Db, id: string, result: Record<string, unknown> = {}) =>
  db.update(jobs).set({ status: 'succeeded', result, finishedAt: new Date() }).where(eq(jobs.id, id));
export const jobFailed = (db: Db, id: string, error: string) =>
  db.update(jobs).set({ status: 'failed', error, finishedAt: new Date() }).where(eq(jobs.id, id));
export const isJobCancelled = async (db: Db, id: string) => {
  const r = await db.execute(sql`select status from jobs where id = ${id}`);
  return (r.rows[0] as { status?: string } | undefined)?.status === 'cancelled';
};
