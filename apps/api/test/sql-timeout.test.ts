import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { makeApp } from './helpers.js';
import { isStatementTimeout } from '../src/lib/sql.js';

describe('statement timeouts are recognised through the Drizzle wrapper', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  it('sees 57014 on the wrapped error, and nothing else counts as one', async () => {
    const err = await ctx.app.db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = 10`);
      await tx.execute(sql`select pg_sleep(1)`);
    }).catch((e: unknown) => e);
    expect(isStatementTimeout(err)).toBe(true);
    const other = await ctx.app.db.execute(sql`select 1/0`).catch((e: unknown) => e);
    expect(isStatementTimeout(other)).toBe(false);
  });
});
