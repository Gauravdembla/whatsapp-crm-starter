import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { createDb, createPool, type Db } from '@aoe/db';
import type pg from 'pg';

declare module 'fastify' {
  interface FastifyInstance { db: Db; pool: pg.Pool }
}

export default fp(async (app: FastifyInstance, opts: { connectionString: string; max?: number; pool?: pg.Pool }) => {
  const pool = opts.pool ?? createPool(opts.connectionString, opts.max ?? 20);
  app.decorate('pool', pool);
  app.decorate('db', createDb(pool));
  if (!opts.pool) app.addHook('onClose', async () => { await pool.end(); });
}, { name: 'db' });
