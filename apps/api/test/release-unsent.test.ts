import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';
import { q, seedContacts } from './messaging-helpers.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';
import { releasedOverlap, releasedRows, withoutReleased, type SetStats } from '../src/modules/planner/data.js';
import { releaseUnsent } from '../src/modules/batches/release.js';

describe('releasing people a run never sent (7 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await seedContacts(ctx.app, 20);
    await q(ctx.app, `update contacts set name = 'Lead Person', lead_source = 'SET-A', primary_lead_source = null`);
  });

  it('counts first, then frees only the people never sent, restoring their earlier send; the planner offers them first', async () => {
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: bearer(admin), payload: { count: 10, batchSize: 5, labelPrefix: 'R' } })).json();
    await reserveRun(ctx.app, run.id);
    const members = await q<{ phone_e164: string; contact_id: string }>(ctx.app, `select m.phone_e164, m.contact_id from batch_members m join batches b on b.id = m.batch_id where b.run_id = $1 order by m.phone_e164`, [run.id]);
    expect(members).toHaveLength(10);
    // One of them had an earlier send on 10 Sep: that date and count come back after the release.
    const earlier = members[0]!.contact_id;
    await q(ctx.app, `insert into contact_campaign_usage (contact_id, kind, batch_label, used_at) values ($1, 'whatsapp_export', 'Batch-9-old', '2026-09-10')`, [earlier]);
    // 6 got their message; 4 (including the one with the earlier send) did not.
    for (const m of members.slice(4)) await q(ctx.app, `insert into external_messages (wamid, phone_e164, contact_id, status, sent_at, last_event_at) values ($1, $2, $3, 'delivered', now(), now())`, [`w-${m.phone_e164}`, m.phone_e164, m.contact_id]);

    const counts = await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}/unsent`, headers: bearer(admin) });
    expect(counts.json()).toEqual({ members: 10, sent: 6, notSent: 4, batchesWithNotSent: 1, released: 0 });
    // Counting changed nothing.
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where batch_label like 'R-Batch-%'`))[0]!.n).toBe(10);

    // Before the sending is over, "not sent" only means "not sent yet": the release is refused.
    const early = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/release-unsent`, headers: bearer(admin) });
    expect(early.statusCode).toBe(409);
    expect(early.json().title).toBe('release_too_early');
    await q(ctx.app, `update batch_runs set created_at = now() - interval '25 hours' where id = $1`, [run.id]);
    // A second press while the first is still working is refused, not repeated.
    const [done, again] = await Promise.allSettled([releaseUnsent(ctx.app, run.id, true, null), releaseUnsent(ctx.app, run.id, true, null)]);
    expect(done).toEqual({ status: 'fulfilled', value: { members: 10, sent: 6, notSent: 0, batchesWithNotSent: 0, released: 4 } });
    expect(again).toMatchObject({ status: 'rejected', reason: { status: 409, code: 'release_running' } });
    const freed = members.slice(0, 4).map((m) => m.contact_id), kept = members.slice(4).map((m) => m.contact_id);
    const state = await q<{ id: string; last: string | null; cnt: number; label: string | null }>(ctx.app, `select id, last_wa_export_at::date::text as last, wa_export_count as cnt, wa_batch_label as label from contacts where id = any($1)`, [[...freed, ...kept]]);
    const by = new Map(state.map((s) => [s.id, s]));
    for (const id of freed) expect(by.get(id)!.label ?? '').not.toMatch(/^R-Batch/);
    expect(by.get(earlier)).toMatchObject({ last: '2026-09-10', cnt: 1, label: 'Batch-9-old' });
    for (const id of kept) expect(by.get(id)!.label).toMatch(/^R-Batch/);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from batch_members m join batches b on b.id = m.batch_id where b.run_id = $1 and m.released_at is not null`, [run.id]))[0]!.n).toBe(4);
    // A second release finds nobody left.
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}/unsent`, headers: bearer(admin) })).json()).toMatchObject({ notSent: 0, released: 4 });

    // The audience finds exactly the released people, and the planner offers them first, all of them.
    const pv = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: bearer(admin), payload: { audience: { include: { leadSourceQuotas: [{ source: `@run:${run.id}`, limit: 100 }] }, exclude: { recentlyContactedDays: 20 } } } });
    expect(pv.statusCode, pv.body).toBe(200);
    expect(pv.json().selected).toBe(4);
    const rows = await releasedRows(ctx.app, 20);
    expect(rows).toEqual([expect.objectContaining({ source: `@run:${run.id}`, available: 4, take: 4, use: true, tier: 'rule' })]);
    // They are also in their own data set; the plan must not count them there again (7 Oct 2026: 12,515 short).
    const overlap = await releasedOverlap(ctx.app, 20);
    expect(overlap).toEqual(new Map([['SET-A', 4]]));
    const setA = { source: 'SET-A', contacts: 20, available: 10, payers: 0, revenue90: 0, sent: 0, pending: 0, registered: 0, lastUsed: null, sent60: 0, sales60: 0 } satisfies SetStats;
    expect(withoutReleased([setA], overlap)[0]!.available).toBe(6);
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/release-unsent`, headers: bearer(agent) })).statusCode).toBe(403);
  });
});
