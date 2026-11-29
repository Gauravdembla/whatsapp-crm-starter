import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/healthz', { schema: { tags: ['system'], response: { 200: z.object({ ok: z.literal(true) }) } } }, async () => ({ ok: true as const }));
  app.get('/readyz', { schema: { tags: ['system'], response: { 200: z.object({ ok: z.boolean(), db: z.boolean(), version: z.string() }), 503: z.object({ ok: z.boolean(), db: z.boolean(), version: z.string() }) } } }, async (_req, reply) => {
    let db = false;
    try { await app.db.execute(sql`select 1`); db = true; } catch { /* not ready */ }
    if (!db) reply.status(503);
    return { ok: db, db, version: '1.0.0' };
  });
};
export default healthRoutes;
