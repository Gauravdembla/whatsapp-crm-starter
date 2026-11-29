import 'dotenv/config';
import pg from 'pg';
import { runMigrations } from '@aoe/db';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/aoe_crm_test';

export default async function globalSetup() {
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await admin.connect();
  await admin.query('drop schema public cascade; create schema public;');
  await admin.query('drop schema if exists pgboss cascade;');
  await admin.end();
  await runMigrations(TEST_DATABASE_URL);
}
