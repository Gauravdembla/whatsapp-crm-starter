import pg from 'pg';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { TEST_DATABASE_URL } from './setup.js';

/** Import/export files land under the OS temp dir (per database name) so test runs never write into the repo. */
export const TEST_DATA_DIR = process.env.TEST_DATA_DIR ?? join(tmpdir(), `aoe-test-data-${TEST_DATABASE_URL.split('/').pop()}`);

export const testEnv = () => loadEnv({
  NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, LOG_LEVEL: 'silent', DATA_DIR: TEST_DATA_DIR,
  JWT_SECRET: process.env.JWT_SECRET ?? 'test-secret-test-secret-test-secret-1234',
  TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY ?? '0'.repeat(64),
});

export async function makeApp(): Promise<{ app: FastifyInstance; pool: pg.Pool; close: () => Promise<void> }> {
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 4 });
  const app = await buildApp({ env: testEnv(), pool, logger: false });
  await app.ready();
  return { app, pool, close: async () => { await app.close(); await pool.end(); } };
}

/** Truncate all app tables between tests (keeps seeded definitions when `keep` given). */
export async function truncateAll(pool: pg.Pool, keep: string[] = []) {
  const { rows } = await pool.query<{ tablename: string }>(`select tablename from pg_tables where schemaname='public' and tablename not in ('schema_migrations')`);
  const names = rows.map(r => r.tablename).filter(n => !keep.includes(n));
  if (names.length) await pool.query(`truncate ${names.map(n => `"${n}"`).join(', ')} restart identity cascade`);
}
