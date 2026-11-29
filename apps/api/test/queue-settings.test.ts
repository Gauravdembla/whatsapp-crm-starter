import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeApp } from './helpers.js';
import { q } from './messaging-helpers.js';
import { QUEUES, ensureQueue, syncQueueSettings } from '../src/plugins/boss.js';

describe('queue settings follow the code', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  it('updates a queue that was created with older limits, and leaves its policy alone', async () => {
    const name = QUEUES.sheetSync;
    await ensureQueue(ctx.app.boss, name, { expireInSeconds: 900, retryLimit: 2 });
    await ensureQueue(ctx.app.boss, name, { expireInSeconds: 3600, retryLimit: 1 });
    const before = await q<{ expire_seconds: number }>(ctx.app, 'select expire_seconds from pgboss.queue where name = $1', [name]);
    await syncQueueSettings(ctx.app.boss, name, { policy: 'stately', expireInSeconds: 3600, retryLimit: 1, retryDelay: 60 });
    const after = await q<{ expire_seconds: number; retry_limit: number; retry_delay: number; policy: string }>(ctx.app, 'select expire_seconds, retry_limit, retry_delay, policy from pgboss.queue where name = $1', [name]);
    expect(before[0]!.expire_seconds).toBe(900);
    expect(after[0]).toEqual({ expire_seconds: 3600, retry_limit: 1, retry_delay: 60, policy: 'standard' });
  });
});
