import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { phone, q, seedAdmin, seedContacts } from './messaging-helpers.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';

/**
 * 0-4: LYF, 0-2 messaged yesterday. 5-14: other leads, 5-7 messaged yesterday. 15: a customer.
 * A top-up run of 9 with a 3-day skip takes all five LYF (even the recent three), then four of the
 * seven other leads that were not messaged recently.
 */
describe('top up: the chosen sources in full, then the rest with the skip', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedAdmin(ctx.app)).headers;
    await seedContacts(ctx.app, 16);
    const ph = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => phone(a + i));
    await q(ctx.app, `update contacts set lead_source = 'LYF' where phone_e164 = any($1)`, [ph(0, 4)]);
    await q(ctx.app, `update contacts set last_wa_export_at = now() - interval '1 day', wa_export_count = 1 where phone_e164 = any($1)`, [[...ph(0, 2), ...ph(5, 7)]]);
    await q(ctx.app, `update contacts set lifecycle = 'customer' where phone_e164 = $1`, [phone(15)]);
    await ctx.pool.query('analyze contacts');
  });

  const audience = (limit: number | null) => ({ include: { leadSources: ['LYF'] }, exclude: { recentlyContactedDays: 3 }, limit, topUp: true });

  it('previews both parts', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: audience(9) } });
    expect(r.statusCode, r.body).toBe(200);
    const p = r.json();
    expect(p.topUp).toEqual({ fromSources: 5, fromTopUp: 4, topUpAvailable: 7 });
    expect(p.selected).toBe(9);
    const short = (await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: audience(20) } })).json();
    expect(short.topUp).toEqual({ fromSources: 5, fromTopUp: 7, topUpAvailable: 7 });
    expect(short.advisories.some((a: { code: string }) => a.code === 'short_of_limit')).toBe(true);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: audience(null) } })).statusCode).toBe(400);
  });

  it('reserves the sources whatever their last message, then tops up only with people not messaged recently', async () => {
    const created = await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { batchSize: 5, audience: audience(9) } });
    expect(created.statusCode, created.body).toBe(201);
    const res = await reserveRun(ctx.app, created.json().id);
    expect(res.reserved).toBe(9);
    const got = (await q<{ phone_e164: string }>(ctx.app, `select phone_e164 from batch_members order by phone_e164`)).map((r) => r.phone_e164);
    expect(got.slice(0, 5)).toEqual([0, 1, 2, 3, 4].map(phone));
    const rest = got.slice(5);
    expect(rest).toHaveLength(4);
    expect(rest.every((p) => [8, 9, 10, 11, 12, 13, 14].map(phone).includes(p))).toBe(true);
    expect(new Set(got).size).toBe(9);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { batchSize: 5, audience: audience(null) } })).statusCode).toBe(400);
  });
});
