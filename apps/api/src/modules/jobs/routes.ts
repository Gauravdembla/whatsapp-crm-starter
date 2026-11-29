import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { jobs } from '@aoe/db';
import { JOB_STATUSES } from '@aoe/shared';
import { notFound } from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { pageQuery, paged } from '../../lib/pagination.js';

export const jobDto = z.object({
  id: z.string().uuid(), type: z.string(), status: z.enum(JOB_STATUSES), params: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()).nullable(), error: z.string().nullable(), total: z.number().nullable(),
  processed: z.number(), failed: z.number(), createdBy: z.string().uuid().nullable(), createdAt: z.date(), startedAt: z.date().nullable(), finishedAt: z.date().nullable(),
});

const jobRoutes: FastifyPluginAsyncZod = async (app) => {
  const T = ['jobs'];
  app.get('/jobs', { preHandler: app.requireUser(), schema: { tags: T, querystring: pageQuery.extend({ type: z.string().optional(), status: z.enum(JOB_STATUSES).optional() }), response: { 200: paged(jobDto) } } }, async (req) => {
    const c = decodeCursor<{ t: string; i: string }>(req.query.cursor);
    const where = and(
      req.query.type ? eq(jobs.type, req.query.type) : undefined,
      req.query.status ? eq(jobs.status, req.query.status) : undefined,
      c ? lt(jobs.createdAt, new Date(c.t)) : undefined,
    );
    const rows = await app.db.select().from(jobs).where(where).orderBy(desc(jobs.createdAt), desc(jobs.id)).limit(req.query.limit + 1);
    const hasMore = rows.length > req.query.limit; const data = rows.slice(0, req.query.limit);
    const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  });
  app.get('/jobs/:id', { preHandler: app.requireUser(), schema: { tags: T, params: z.object({ id: z.string().uuid() }), response: { 200: jobDto } } }, async (req) => {
    const [j] = await app.db.select().from(jobs).where(eq(jobs.id, req.params.id)).limit(1);
    if (!j) throw notFound('Job'); return j;
  });
  /** Queued jobs are cancelled in pg-boss too; running jobs are flagged and chunked workers stop at their next `isJobCancelled` check. */
  app.post('/jobs/:id/cancel', { preHandler: app.requireUser(['admin', 'manager']), schema: { tags: T, params: z.object({ id: z.string().uuid() }), response: { 200: jobDto } } }, async (req) => {
    const [j] = await app.db.update(jobs).set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(jobs.id, req.params.id), inArray(jobs.status, ['queued', 'running']))).returning();
    if (!j) throw notFound('Cancellable job');
    await app.boss.cancel(j.type, j.id).catch(() => {});
    return j;
  });
};
export default jobRoutes;
