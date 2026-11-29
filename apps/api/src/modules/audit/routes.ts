import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { auditLog } from '@aoe/db';
import { ACTOR_TYPES } from '@aoe/shared';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { pageQuery, paged } from '../../lib/pagination.js';

export const auditEntryDto = z.object({
  id: z.number(), actorType: z.enum(ACTOR_TYPES), actorId: z.string().uuid().nullable(), actorLabel: z.string().nullable(), action: z.string(),
  entityType: z.string().nullable(), entityId: z.string().nullable(), changes: z.record(z.string(), z.unknown()).nullable(),
  requestId: z.string().nullable(), ip: z.string().nullable(), jobId: z.string().uuid().nullable(), createdAt: z.date(),
});
const query = pageQuery.extend({
  entityType: z.string().optional(), entityId: z.string().optional(), actorId: z.string().uuid().optional(), action: z.string().optional(),
  from: z.coerce.date().optional(), to: z.coerce.date().optional(),
});

const auditRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/audit-log', { preHandler: app.requireUser(['admin']), schema: { tags: ['audit'], querystring: query, response: { 200: paged(auditEntryDto) } } }, async (req) => {
    const q = req.query;
    const c = decodeCursor<{ t: string; i: number }>(q.cursor);
    const rows = await app.db.select().from(auditLog).where(and(
      q.entityType ? eq(auditLog.entityType, q.entityType) : undefined,
      q.entityId ? eq(auditLog.entityId, q.entityId) : undefined,
      q.actorId ? eq(auditLog.actorId, q.actorId) : undefined,
      q.action ? eq(auditLog.action, q.action) : undefined,
      q.from ? gte(auditLog.createdAt, q.from) : undefined,
      q.to ? lte(auditLog.createdAt, q.to) : undefined,
      c ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (${new Date(c.t)}::timestamptz, ${c.i}::bigint)` : undefined,
    )).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit; const data = rows.slice(0, q.limit); const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  });
};
export default auditRoutes;
