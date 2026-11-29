import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { q } from './messaging-helpers.js';
import { pruneWebhookInbox } from '../src/jobs/maintenance.js';

describe('raw webhooks are kept 7 days (the owner, 25 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); });

  it('deletes processed rows older than 7 days in chunks, keeps unprocessed and recent ones', async () => {
    // 12,000 old processed rows (more than two 5,000 chunks), 3 old unprocessed, 50 recent processed: ids grow with time.
    await q(ctx.app, `insert into webhook_inbox (app_slug, received_at, payload, processed_at)
      select 'meta', now() - interval '20 days' + (g * interval '1 second'), '{}'::jsonb, now() - interval '19 days' from generate_series(1, 12000) g`);
    await q(ctx.app, `insert into webhook_inbox (app_slug, received_at, payload) select 'meta', now() - interval '10 days', '{}'::jsonb from generate_series(1, 3)`);
    await q(ctx.app, `insert into webhook_inbox (app_slug, received_at, payload, processed_at) select 'meta', now() - interval '2 days', '{}'::jsonb, now() - interval '2 days' from generate_series(1, 50)`);
    expect(await pruneWebhookInbox(ctx.app)).toBe(12_000);
    const left = await q<{ processed: boolean; recent: boolean; n: string }>(ctx.app, `select processed_at is not null as processed, received_at > now() - interval '7 days' as recent, count(*)::text as n from webhook_inbox group by 1, 2 order by 1, 2`);
    expect(left).toEqual([{ processed: false, recent: false, n: '3' }, { processed: true, recent: true, n: '50' }]);
    expect(await pruneWebhookInbox(ctx.app)).toBe(0);
  });
});
