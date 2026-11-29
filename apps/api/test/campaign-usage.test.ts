import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { phone, q, seedApiKey, seedContacts } from './messaging-helpers.js';

/** Numbers the way a Google Sheet holds them: spaces, dashes, a leading 0, a +91, and junk. */
const sheet = (i: number) => phone(i).slice(3);
const spellings = [`${sheet(0).slice(0, 5)} ${sheet(0).slice(5)}`, `+91 ${sheet(1)}`, `0${sheet(2)}`, sheet(3), sheet(4), '12', sheet(50)];

describe('campaign usage from a sheet', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedApiKey(ctx.app, ['contacts:read', 'usage:write'])).headers;
    await seedContacts(ctx.app, 5);
    await ctx.pool.query(`update contacts set lifecycle = 'customer' where phone_e164 = $1`, [phone(3)]);
    await ctx.pool.query(`update contacts set suppressed_at = now() where phone_e164 = $1`, [phone(4)]);
    await ctx.pool.query(`update contacts set last_wa_export_at = now() - interval '12 days', wa_batch_label = 'Batch-N-20-09-2026' where phone_e164 = $1`, [phone(1)]);
  });

  it('lookup answers in the sheet\'s order and spelling, with status and last send', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/lookup', headers: H, payload: { phones: spellings } });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { rows: { phone: string; status: string; lastSentAt: string | null; lastLabel: string | null; sendsLast30Days: number }[]; counts: Record<string, number> };
    expect(body.rows.map((r) => [r.phone, r.status])).toEqual([
      [spellings[0], 'ok'], [spellings[1], 'ok'], [spellings[2], 'ok'], [spellings[3], 'customer'], [spellings[4], 'unsubscribed'], ['12', 'invalid'], [sheet(50), 'not_in_crm'],
    ]);
    expect(body.rows[0]!.lastSentAt).toBeNull();
    expect(body.rows[1]!.lastSentAt).not.toBeNull();
    expect(body.rows[1]!.lastLabel).toBe('Batch-N-20-09-2026');
    expect(body.counts).toEqual({ ok: 3, customer: 1, unsubscribed: 1, invalid: 1, notInCrm: 1 });
  });

  it('mark stamps the people like a daily run, flags unsubscribed numbers, and is safe to repeat', async () => {
    const mark = () => ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/mark', headers: H, payload: { phones: spellings, label: '02-10-2026 - 11 AM' } });
    const first = await mark();
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ marked: 5, alreadyMarked: 0, unsubscribed: 1, notInCrm: 1, invalid: 1, unsubscribedPhones: [spellings[4]] });
    const stamped = await q<{ phone_e164: string; last: Date | null; label: string | null; n: number }>(ctx.app,
      `select phone_e164, last_wa_export_at as last, wa_batch_label as label, wa_export_count as n from contacts order by phone_e164`);
    expect(stamped.map((r) => [r.phone_e164, r.label, r.n])).toEqual([
      [phone(0), '02-10-2026 - 11 AM', 1], [phone(1), '02-10-2026 - 11 AM', 1], [phone(2), '02-10-2026 - 11 AM', 1], [phone(3), '02-10-2026 - 11 AM', 1], [phone(4), '02-10-2026 - 11 AM', 1],
    ]);
    expect(stamped.every((r) => r.last && Date.now() - new Date(r.last).getTime() < 60_000)).toBe(true);
    // The sheet's spelling is never written anywhere.
    const raw = await q<{ phone_raw: string | null }>(ctx.app, `select phone_raw from contacts where phone_e164 = $1`, [phone(0)]);
    expect(raw[0]!.phone_raw).toBeNull();

    const again = await mark();
    expect(again.json()).toMatchObject({ marked: 0, alreadyMarked: 5 });
    const usage = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where batch_label = '02-10-2026 - 11 AM'`);
    expect(usage[0]!.n).toBe(5);

    // The lookup now sees today's send.
    const look = await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/lookup', headers: H, payload: { phones: [spellings[0]!] } });
    expect(look.json().rows[0]).toMatchObject({ status: 'ok', lastLabel: '02-10-2026 - 11 AM', sendsLast30Days: 1 });
  });

  it('needs the usage:write scope to mark, and read to look up', async () => {
    const readOnly = (await seedApiKey(ctx.app, ['contacts:read'])).headers;
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/mark', headers: readOnly, payload: { phones: [sheet(0)], label: 'x' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/lookup', headers: readOnly, payload: { phones: [sheet(0)] } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/lookup', payload: { phones: [sheet(0)] } })).statusCode).toBe(401);
  });
});
