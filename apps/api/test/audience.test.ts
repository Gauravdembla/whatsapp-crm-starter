import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, truncateAll } from './helpers.js';
import { clearSupplyCache, previewLimits } from '../src/modules/audience/service.js';
import { seedAuth, seedCustomFields } from './contacts-helpers.js';
import { phone, q, seedContacts } from './messaging-helpers.js';
import { newId } from '../src/lib/ids.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';
import type { AudienceDefinitionInput, AudiencePreviewDto } from '../src/modules/audience/schemas.js';

const WEBINAR_TAG = '23September2026-11:00-AOE';
const GOLD = 'AOE - Gold Members';

/**
 * 100 leads, oldest first (index 0 is oldest), carrying every shape the builder has to reason about.
 * Names are letters only except index 14, so the odd-name rule has one target. Rows are identified
 * by phone, since `phone(i)` sorts in seeding order.
 *  0-19  lead_source RDH-Organic      (10 suppressed, 11 has no mobile, 12 deleted, 13 customer, 14 odd name)
 *  0-4   messaged yesterday           15-17 already registered for the webinar
 * 20-39  lead_source LYF-WHL-DB       (20-24 messaged 10 days ago)
 * 40-44  primary_lead_source RDH-Organic
 * 50-54  tagged "AOE - Gold Members"
 * 60-69  recipients of a past campaign, messaged yesterday
 * 70-74  members of batch "Batch-Old-08-09-2026"
 */
async function seedWorld(app: FastifyInstance) {
  await seedContacts(app, 100);
  const run = (sql: string, values: unknown[] = []) => app.pool.query(sql, values);
  const between = (a: number, b: number) => [phone(a), phone(b)];
  await run(`update contacts set lead_source = 'RDH-Organic' where phone_e164 between $1 and $2`, between(0, 19));
  await run(`update contacts set lead_source = 'LYF-WHL-DB' where phone_e164 between $1 and $2`, between(20, 39));
  await run(`update contacts set primary_lead_source = 'RDH-Organic' where phone_e164 between $1 and $2`, between(40, 44));
  await run(`update contacts set last_wa_export_at = now() - interval '1 day', wa_export_count = 1 where phone_e164 between $1 and $2`, between(0, 4));
  await run(`update contacts set last_wa_export_at = now() - interval '10 days', wa_export_count = 1 where phone_e164 between $1 and $2`, between(20, 24));
  await run(`update contacts set attributes = jsonb_build_object('webinar_tag', $3::text) where phone_e164 between $1 and $2`, [...between(15, 17), WEBINAR_TAG]);
  const unsafe = await run(`select id from contacts where phone_e164 in ($1, $2, $3) order by phone_e164`, [phone(10), phone(11), phone(12)]);
  await run(`update contacts set suppressed_at = now() where phone_e164 = $1`, [phone(10)]);
  await run(`update contacts set phone_e164 = null where phone_e164 = $1`, [phone(11)]);
  await run(`update contacts set deleted_at = now() where phone_e164 = $1`, [phone(12)]);
  await run(`update contacts set lifecycle = 'customer' where phone_e164 = $1`, [phone(13)]);
  // Letters only, so the "odd name" exclusion has exactly one target to find.
  await run(`update contacts set name = 'Ravi Kumar'`);
  await run(`update contacts set name = 'Ravi @ Home' where phone_e164 = $1`, [phone(14)]);

  const tagId = newId();
  await run(`insert into tags (id, name) values ($1, $2)`, [tagId, GOLD]);
  await run(`insert into contact_tags (contact_id, tag_id) select id, $3 from contacts where phone_e164 between $1 and $2`, [...between(50, 54), tagId]);

  const connectionId = newId();
  await run(`insert into whatsapp_connections (id, name, phone_number_id, access_token_enc) values ($1, 'Sender A', 'pn-1', '\\x00')`, [connectionId]);
  const campaignId = newId();
  await run(`insert into campaigns (id, name, connection_id, audience_type, audience_ref, status, started_at)
             values ($1, '08 Sept campaign', $2, 'all_fresh', '{"count":10}', 'completed', now() - interval '15 days')`, [campaignId, connectionId]);
  await run(`insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, status)
             select $1, id, phone_e164, name, 'delivered' from contacts where phone_e164 between $2 and $3`, [campaignId, ...between(60, 69)]);
  await run(`update contacts set last_wa_export_at = now() - interval '1 day', wa_export_count = 1 where phone_e164 between $1 and $2`, between(60, 69));

  const batchRunId = newId(), batchId = newId();
  await run(`insert into batch_runs (id, kind, batch_size, status) values ($1, 'fresh', 100, 'ready')`, [batchRunId]);
  await run(`insert into batches (id, run_id, seq, label, member_count) values ($1, $2, 1, 'Batch-Old-08-09-2026', 5)`, [batchId, batchRunId]);
  await run(`insert into batch_members (batch_id, contact_id, phone_e164, name) select $1, id, phone_e164, name from contacts where phone_e164 between $2 and $3`, [batchId, ...between(70, 74)]);
  await app.pool.query('analyze contacts');
  return { campaignId, connectionId, batchLabel: 'Batch-Old-08-09-2026', unsafeIds: unsafe.rows.map((r) => (r as { id: string }).id) };
}

describe('audience builder', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  let tokens: Awaited<ReturnType<typeof seedAuth>>;
  let world: Awaited<ReturnType<typeof seedWorld>>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    tokens = await seedAuth(ctx.app);
    H = { authorization: `Bearer ${tokens.admin}` };
    await seedCustomFields(ctx.app);
    world = await seedWorld(ctx.app);
  });

  const preview = async (audience: AudienceDefinitionInput, headers = H): Promise<AudiencePreviewDto> => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers, payload: { audience } });
    if (r.statusCode !== 200) throw new Error(`preview ${r.statusCode}: ${r.body}`);
    return r.json() as AudiencePreviewDto;
  };
  /** The two advisory exclusions off, so a case can isolate what it is testing. */
  const noAdvisories = { recentlyContactedDays: null, customers: false } as const;

  it('unions the include sources and never double-counts an overlap', async () => {
    const p = await preview({
      include: { leadSources: ['RDH-Organic'], campaignIds: [world.campaignId], tags: [GOLD] },
      exclude: noAdvisories,
    });
    // 0-19 (20) + 40-44 (5, by primary_lead_source) + 60-69 (10) + 50-54 (5) = 40, less three safety removals.
    expect(p.total).toBe(37);
    expect(p.countIsExact).toBe(true);
    expect(p.breakdown.removedBySafetyRules).toEqual({ suppressed: 1, noMobile: 1, deleted: 1 });

    // 70-74 are also in the batch, and 0-19 are in both the lead source and (partly) nothing else.
    const overlapping = await preview({ include: { leadSources: ['RDH-Organic'], batchLabels: [world.batchLabel] }, exclude: noAdvisories });
    expect(overlapping.total).toBe(20 + 5 + 5 - 3);
  });

  it('includes by batch label and by tag, and reports the lead-source breakdown', async () => {
    const byBatch = await preview({ include: { batchLabels: [world.batchLabel] }, exclude: noAdvisories });
    expect(byBatch.total).toBe(5);
    const byTag = await preview({ include: { tags: [GOLD] }, exclude: noAdvisories });
    expect(byTag.total).toBe(5);

    const all = await preview({ include: { leadSources: ['RDH-Organic', 'LYF-WHL-DB'] }, exclude: noAdvisories });
    expect(all.breakdown.byLeadSource).toEqual([
      { value: 'RDH-Organic', count: 22 },  // 17 surviving of 0-19, plus the 5 matched on primary_lead_source
      { value: 'LYF-WHL-DB', count: 20 },
    ]);
  });

  it('subtracts each exclusion in turn', async () => {
    const base = { leadSources: ['RDH-Organic'], campaignIds: [world.campaignId], tags: [GOLD] };
    expect((await preview({ include: base, exclude: noAdvisories })).total).toBe(37);
    expect((await preview({ include: base, exclude: { recentlyContactedDays: null } })).total).toBe(36); // customers default true
    expect((await preview({ include: base, exclude: { recentlyContactedDays: null, nameHasSpecialCharacters: true } })).total).toBe(35);
    expect((await preview({ include: base, exclude: { recentlyContactedDays: null, nameHasSpecialCharacters: true, tags: [GOLD] } })).total).toBe(30);
    expect((await preview({
      include: base,
      exclude: { recentlyContactedDays: null, nameHasSpecialCharacters: true, tags: [GOLD], campaignIds: [world.campaignId] },
    })).total).toBe(20);
    // Excluding a lead source that nobody in the pool has changes nothing.
    expect((await preview({ include: base, exclude: { ...noAdvisories, leadSources: ['LYF-WHL-DB'] } })).total).toBe(37);
  });

  it('always removes suppressed, mobile-less and deleted contacts, whatever the operator asks for', async () => {
    expect(world.unsafeIds).toHaveLength(3);
    const p = await preview({ include: { contactIds: world.unsafeIds }, exclude: noAdvisories });
    expect(p.total).toBe(0);
    expect(p.breakdown.removedBySafetyRules).toEqual({ suppressed: 1, noMobile: 1, deleted: 1 });
  });

  it('advises on recent contact rather than silently dropping it, and the toggle flips it', async () => {
    const include = { leadSources: ['RDH-Organic'], campaignIds: [world.campaignId] };
    const excluded = await preview({ include, exclude: { customers: false } });
    // 0-19 + 40-44 + 60-69 = 35, less 3 safety removals = 32 in the pool; 0-4 and 60-69 are recent.
    expect(excluded.total).toBe(17);
    const advisory = excluded.advisories.find((a) => a.code === 'recently_contacted');
    expect(advisory).toMatchObject({ count: 15, days: 3, excludedNow: true });
    expect(advisory?.message).toContain('messaged in the last 3 days');

    const kept = await preview({ include, exclude: { customers: false, includeRecentlyContacted: true } });
    expect(kept.total).toBe(32);
    expect(kept.advisories.find((a) => a.code === 'recently_contacted')).toMatchObject({ count: 15, excludedNow: false });

    // The window is per-campaign, not a constant: nobody was messaged in the last hour.
    const zero = await preview({ include, exclude: { customers: false, recentlyContactedDays: 0 } });
    expect(zero.total).toBe(32);
    // A 30-day window also catches 20-24 — who are not in this include set, so the count is unchanged.
    const wide = await preview({ include, exclude: { customers: false, recentlyContactedDays: 30 } });
    expect(wide.advisories.find((a) => a.code === 'recently_contacted')?.count).toBe(15);
  });

  it('counts a WhatsApp send the CRM did not batch (wa.team automations) as recent contact', async () => {
    const include = { leadSources: ['RDH-Organic'], campaignIds: [world.campaignId] };
    const [yesterday, lastMonth] = (await ctx.pool.query(`
      select id from contacts where lead_source = 'RDH-Organic' and last_wa_export_at is null
        and deleted_at is null and suppressed_at is null and phone_e164 is not null order by phone_e164 limit 2`)).rows as { id: string }[];
    await ctx.pool.query(`insert into contact_message_stats (contact_id, sent, last_sent_at) values ($1, 1, now() - interval '1 day'), ($2, 1, now() - interval '20 days')`, [yesterday!.id, lastMonth!.id]);

    const excluded = await preview({ include, exclude: { customers: false } });
    expect(excluded.total).toBe(16);
    expect(excluded.advisories.find((a) => a.code === 'recently_contacted')).toMatchObject({ count: 16, excludedNow: true });
    expect((await preview({ include, exclude: { customers: false, includeRecentlyContacted: true } })).total).toBe(32);
    expect((await preview({ include, exclude: { customers: false, recentlyContactedDays: 30 } })).total).toBe(15);
    const buckets = (await preview({ include, exclude: { customers: false, includeRecentlyContacted: true } })).breakdown.byRecency;
    expect(buckets.find((b) => b.bucket === '0-3 days')?.count).toBe(16);
  });

  it('cooldown: rests each person by their behaviour, and the reserve honours it', async () => {
    // Fresh LYF-WHL-DB contacts (25-49 minus safety removals) get a history each; the rest stay untouched.
    const ph = (i: number) => phone(i);
    const stamp = (i: number, daysAgo: number, sends30: number) => Promise.all([
      ctx.pool.query(`update contacts set last_wa_export_at = now() - ($2 || ' days')::interval, wa_export_count = $3 where phone_e164 = $1`, [ph(i), String(daysAgo), sends30]),
      ...Array.from({ length: sends30 }, (_, k) => ctx.pool.query(`insert into contact_campaign_usage (contact_id, kind, batch_label, used_at) select id, 'whatsapp_export', 'CD-' || $2, now() - ($3 || ' days')::interval from contacts where phone_e164 = $1`, [ph(i), String(k), String(daysAgo + k)])),
    ]);
    const stats = (i: number, s: Record<string, string>) => ctx.pool.query(`insert into contact_message_stats (contact_id, last_sent_at, last_delivered_at, last_read_at, last_inbound_at) select id, ${s['sent'] ?? 'null'}, ${s['delivered'] ?? 'null'}, ${s['read'] ?? 'null'}, ${s['inbound'] ?? 'null'} from contacts where phone_e164 = $1`, [ph(i)]);
    const d = (n: number) => `now() - interval '${n} days'`;
    // 25: engaged, messaged 4 days ago, 2 sends → free. 26: engaged, messaged 2 days ago → resting. 27: engaged, 8 sends in 30 days → resting (ceiling).
    await stamp(25, 4, 2); await stats(25, { sent: d(4), delivered: d(4), read: d(4) });
    await stamp(26, 2, 1); await stats(26, { sent: d(2), delivered: d(2), inbound: d(1) });
    await stamp(27, 4, 8); await stats(27, { sent: d(4), delivered: d(4), read: d(3) });
    // 28: delivered, unread, 11 days ago → free. 29: delivered, unread, 5 days ago → resting. 30: delivered, 4 sends → resting.
    await stamp(28, 11, 1); await stats(28, { sent: d(11), delivered: d(11) });
    await stamp(29, 5, 1); await stats(29, { sent: d(5), delivered: d(5) });
    await stamp(30, 12, 4); await stats(30, { sent: d(12), delivered: d(12) });
    // 31: cold (read 60 days ago), messaged 31 days ago → free. 32: cold, 20 days ago → resting. 33: no stats row at all, 20 days ago → resting. 34: no stats, 40 days ago → free.
    await stamp(31, 31, 1); await stats(31, { sent: d(31), delivered: d(31), read: d(60) });
    await stamp(32, 20, 1); await stats(32, { sent: d(20) });
    await stamp(33, 20, 1);
    await stamp(34, 40, 1);
    await ctx.pool.query('analyze contacts');

    const include = { leadSources: ['LYF-WHL-DB'] };
    const off = await preview({ include, exclude: { recentlyContactedDays: null, customers: false } });
    const flat30 = await preview({ include, exclude: { recentlyContactedDays: 30, customers: false } });
    const on = await preview({ include, exclude: { cooldown: true, customers: false } });
    const resting30 = flat30.advisories.find((a) => a.code === 'recently_contacted')?.count ?? 0;
    // Everyone the flat 30-day rule rests is resting here too, except 25 (engaged, 4 days) and 28 (delivered, 11 days).
    const advisory = on.advisories.find((a) => a.code === 'recently_contacted');
    expect(advisory).toMatchObject({ count: resting30 - 2, days: null, excludedNow: true });
    expect(advisory?.message).toContain('cooldown');
    expect(on.total).toBe(off.total - (resting30 - 2));
    const kept = await preview({ include, exclude: { cooldown: true, customers: false, includeRecentlyContacted: true } });
    expect(kept.total).toBe(off.total);

    const run = await createRun({ batchSize: 100, audience: { include, exclude: { cooldown: true, customers: false }, limit: 100 } });
    await reserveRun(ctx.app, run.id);
    const got = (await q<{ phone_e164: string }>(ctx.app, `select m.phone_e164 from batch_members m`)).map((r) => r.phone_e164);
    for (const i of [25, 28, 31, 34]) expect(got).toContain(ph(i));
    for (const i of [26, 27, 29, 30, 32, 33]) expect(got).not.toContain(ph(i));
  });

  it('a run of the people who replied "yes" in the last N days, whatever the skip window says', async () => {
    const ids = (await q<{ id: string; phone_e164: string }>(ctx.app, `select id, phone_e164 from contacts where phone_e164 in ($1, $2, $3) order by phone_e164`, [phone(25), phone(26), phone(27)]));
    const [a, b, c] = ids;
    await ctx.pool.query(`insert into inbound_messages (wamid, contact_id, from_phone, type, text_body, received_at, interest) values
      ('y1', $1, $4, 'text', 'yes i want', now() - interval '1 day', 'interested'),
      ('y2', $2, $5, 'text', 'yes', now() - interval '10 days', 'interested'),
      ('y3', $3, $6, 'text', 'no', now() - interval '1 day', 'not_interested')`, [a!.id, b!.id, c!.id, a!.phone_e164, b!.phone_e164, c!.phone_e164]);
    await ctx.pool.query(`update contacts set last_wa_export_at = now() - interval '1 day' where id = $1`, [a!.id]);

    const three = await preview({ include: { repliedInterestedDays: 3 }, exclude: { recentlyContactedDays: null, customers: false } });
    expect(three.total).toBe(1);
    const thirty = await preview({ include: { repliedInterestedDays: 30 }, exclude: { recentlyContactedDays: null, customers: false } });
    expect(thirty.total).toBe(2);
    // With the 3-day skip left on, the summary says so instead of dropping them silently.
    const skipped = await preview({ include: { repliedInterestedDays: 3 }, exclude: { recentlyContactedDays: 3, customers: false } });
    expect(skipped.total).toBe(0);
    expect(skipped.advisories.find((x) => x.code === 'recently_contacted')).toMatchObject({ count: 1, excludedNow: true });

    const run = await createRun({ batchSize: 100, audience: { include: { repliedInterestedDays: 30 }, exclude: { recentlyContactedDays: null, customers: false }, limit: 100 } });
    await reserveRun(ctx.app, run.id);
    const got = (await q<{ phone_e164: string }>(ctx.app, `select m.phone_e164 from batch_members m join batches b on b.id = m.batch_id where b.run_id = $1 order by 1`, [run.id])).map((r) => r.phone_e164);
    expect(got).toEqual([a!.phone_e164, b!.phone_e164]);
  });

  it('counts a big audience from a fair sample that gives the same figures on every read', async () => {
    await ctx.pool.query('analyze contacts');
    const exact = await preview({ include: { allFresh: true }, exclude: noAdvisories });
    expect(exact.countIsExact).toBe(true);
    previewLimits.poolCap = 10;
    try {
      const reads = await Promise.all([1, 2, 3].map(() => preview({ include: { allFresh: true }, exclude: noAdvisories })));
      expect(reads[0]!.countIsExact).toBe(false);
      expect({ ...reads[1], tookMs: 0 }).toEqual({ ...reads[0], tookMs: 0 });
      expect(reads[2]!.total).toBe(reads[0]!.total);
      expect(reads[0]!.total).toBeGreaterThan(0);
    } finally {
      previewLimits.poolCap = 250_000;
    }
  });

  it('buckets recency around the operator’s own window', async () => {
    const p = await preview({ include: { allFresh: true, leadSources: ['RDH-Organic', 'LYF-WHL-DB'] }, exclude: { customers: false, includeRecentlyContacted: true } });
    const by = Object.fromEntries(p.breakdown.byRecency.map((b) => [b.bucket, b.count]));
    expect(by['0-3 days']).toBe(5);
    expect(by['8-30 days']).toBe(5);
    expect(by['never']).toBe(p.total - 10);
  });

  it('advises on people already registered for the webinar being promoted', async () => {
    const include = { leadSources: ['RDH-Organic'] };
    const p = await preview({ include, exclude: { ...noAdvisories, webinarTag: WEBINAR_TAG } });
    expect(p.breakdown.alreadyRegisteredForWebinar).toBe(3);
    expect(p.advisories.find((a) => a.code === 'already_registered_for_webinar')).toMatchObject({ count: 3, excludedNow: true });
    expect(p.total).toBe(22 - 3);
    const kept = await preview({ include, exclude: { ...noAdvisories, webinarTag: WEBINAR_TAG, includeAlreadyRegistered: true } });
    expect(kept.total).toBe(22);
  });

  it('caps the selection at the limit and advises when the audience is short', async () => {
    const p = await preview({ include: { leadSources: ['RDH-Organic'] }, exclude: noAdvisories, limit: 5 });
    expect(p.total).toBe(22);
    expect(p.selected).toBe(5);
    const short = await preview({ include: { leadSources: ['RDH-Organic'] }, exclude: noAdvisories, limit: 50_000 });
    expect(short.selected).toBe(22);
    expect(short.advisories.find((a) => a.code === 'short_of_limit')).toMatchObject({ count: 50_000 - 22 });
  });

  it('rejects an audience with no source at all', async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: {} } });
    expect(r.statusCode).toBe(400);
    expect(r.json().detail).toContain('at least one audience source');
  });

  it('requires campaigns:read — agents may preview, anonymous callers may not', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', payload: { audience: { include: { allFresh: true } } } })).statusCode).toBe(401);
    const agent = await preview({ include: { allFresh: true } }, { authorization: `Bearer ${tokens.agent}` });
    expect(agent.total).toBeGreaterThan(0);
  });

  it('lists lead sources with counts for both columns', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/v1/contacts/lead-sources', headers: H });
    expect(r.statusCode).toBe(200);
    const none = (await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where lead_source is null and primary_lead_source is null and deleted_at is null`))[0]!.n;
    expect(r.json().data).toEqual([
      { value: '@gd-personal-lead', count: none, primaryCount: 0 },
      { value: '@whatsapp-enquiries', count: 0, primaryCount: 0 },
      { value: 'RDH-Organic', count: 20, primaryCount: 5 },
      { value: 'LYF-WHL-DB', count: 20, primaryCount: 0 },
    ]);
    // Searched by the names shown on screen.
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/contacts/lead-sources?q=gd%20personal', headers: H })).json().data.map((d: { value: string }) => d.value)).toEqual(['@gd-personal-lead']);
    const filtered = (await ctx.app.inject({ method: 'GET', url: '/v1/contacts/lead-sources?q=whl', headers: H })).json();
    expect(filtered.data.map((d: { value: string }) => d.value)).toEqual(['LYF-WHL-DB']);
  });

  // ---------- reservation ----------

  const createRun = async (payload: Record<string, unknown>) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload });
    if (r.statusCode !== 201) throw new Error(`createRun ${r.statusCode}: ${r.body}`);
    return r.json() as { id: string; batches: { id: string; label: string }[] };
  };
  const membersOf = (runId: string) => q<{ phone_e164: string; label: string }>(ctx.app,
    `select m.phone_e164, b.label from batch_members m join batches b on b.id = m.batch_id where b.run_id = $1 order by b.seq, m.phone_e164`, [runId]);

  it('logs which data sets a run used, per run and per day, with a CSV', async () => {
    const run = await createRun({ batchSize: 100, audience: { include: { leadSources: ['RDH-Organic', 'LYF-WHL-DB', 'Ghost-DB'] }, exclude: { recentlyContactedDays: null, customers: false }, limit: 100 } });
    const { reserved } = await reserveRun(ctx.app, run.id);
    expect(reserved).toBeGreaterThan(30);
    const used = await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}/data-used`, headers: H });
    expect(used.statusCode, used.body).toBe(200);
    const body = used.json() as { runId: string; total: number; rows: { leadSource: string; people: number; chosen: boolean; requested: number | null }[] };
    expect(body.runId).toBe(run.id);
    expect(body.total).toBe(reserved);
    expect(body.rows.reduce((n, r) => n + r.people, 0)).toBe(reserved);
    expect(body.rows.map((r) => r.leadSource)).toEqual(['RDH-Organic', 'LYF-WHL-DB', 'Ghost-DB']);
    expect(body.rows.every((r) => r.chosen && r.requested === null)).toBe(true);
    // A chosen data set that gave nobody is still listed, at 0.
    expect(body.rows[2]).toMatchObject({ leadSource: 'Ghost-DB', people: 0 });

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const usage = await ctx.app.inject({ method: 'GET', url: `/v1/reports/data-usage?from=${today}&to=${today}`, headers: H });
    expect(usage.statusCode, usage.body).toBe(200);
    const day = usage.json().days.find((d: { day: string }) => d.day === today);
    // Earlier tests made runs today too, so the day holds at least this run.
    expect(day.total).toBeGreaterThanOrEqual(reserved);
    expect(day.runs).toContainEqual({ runId: run.id, runLabel: expect.any(String), people: reserved });
    expect(day.rows.find((r: { leadSource: string }) => r.leadSource === 'RDH-Organic').people).toBeGreaterThanOrEqual(body.rows[0]!.people);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/reports/data-usage?from=2026-01-01&to=2026-12-31', headers: H })).statusCode).toBe(400);

    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/reports/data-usage.csv?from=${today}&to=${today}`, headers: H });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.body.trim().split('\n');
    expect(lines[0]).toBe('Day,Runs,Data set,People');
    expect(lines.at(-1)).toContain(',(total),');
    expect(csv.body).toContain('RDH-Organic');
  });

  it('keeps the legacy {count, batchSize} run working, as all-fresh', async () => {
    const run = await createRun({ count: 10, batchSize: 5, labelPrefix: 'Legacy' });
    expect(await reserveRun(ctx.app, run.id)).toEqual({ reserved: 10, batches: 2 });
    const d = (await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}`, headers: H })).json();
    expect(d.audience).toMatchObject({ include: { allFresh: true }, limit: 10, order: 'oldest_first' });
  });

  it('reserves from a past campaign and records the new usage so the next run sees it', async () => {
    const run = await createRun({
      batchSize: 4, labelPrefix: 'Resend',
      audience: { include: { campaignIds: [world.campaignId] }, exclude: { recentlyContactedDays: null }, limit: 10 },
    });
    expect(await reserveRun(ctx.app, run.id)).toEqual({ reserved: 10, batches: 3 });
    const members = await membersOf(run.id);
    expect(members.map((m) => m.phone_e164)).toEqual(Array.from({ length: 10 }, (_, i) => phone(60 + i)));

    const usage = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where kind = 'whatsapp_export' and batch_label like 'Resend-Batch-%'`);
    expect(usage[0]!.n).toBe(10);
    const bumped = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where wa_export_count = 2 and wa_batch_label like 'Resend-Batch-%'`);
    expect(bumped[0]!.n).toBe(10);

    // The recency advisory now sees them as contacted today.
    const after = await preview({ include: { campaignIds: [world.campaignId] }, exclude: { customers: false } });
    expect(after.advisories.find((a) => a.code === 'recently_contacted')?.count).toBe(10);
    expect(after.total).toBe(0);
  });

  it('honours the ordering', async () => {
    const newest = await createRun({ batchSize: 3, labelPrefix: 'Newest', audience: { include: { leadSources: ['LYF-WHL-DB'] }, exclude: { recentlyContactedDays: null }, limit: 3, order: 'newest_first' } });
    await reserveRun(ctx.app, newest.id);
    expect((await membersOf(newest.id)).map((m) => m.phone_e164)).toEqual([phone(37), phone(38), phone(39)]);

    // "Waiting longest" is longest since the last message: 25-39 have never been messaged, so they
    // come before 20-24, who were messaged ten days ago.
    const oldest = await createRun({ batchSize: 3, labelPrefix: 'Oldest', audience: { include: { leadSources: ['LYF-WHL-DB'] }, exclude: { recentlyContactedDays: null }, limit: 3, order: 'oldest_first' } });
    await reserveRun(ctx.app, oldest.id);
    expect((await membersOf(oldest.id)).map((m) => m.phone_e164)).toEqual([phone(25), phone(26), phone(27)]);

    // Among contacts that have all been messaged, the one rested longest comes first.
    for (const [i, days] of [[30, 60], [31, 20], [32, 5]] as [number, number][]) {
      await ctx.pool.query(`update contacts set last_wa_export_at = now() - ($2 || ' days')::interval where phone_e164 = $1`, [phone(i), String(days)]);
    }
    const rested = await createRun({
      batchSize: 3, labelPrefix: 'Rested',
      audience: { include: { phones: [phone(32), phone(30), phone(31)] }, exclude: { recentlyContactedDays: null }, limit: 3, order: 'oldest_first' },
    });
    await reserveRun(ctx.app, rested.id);
    expect((await membersOf(rested.id)).map((m) => m.phone_e164)).toEqual([phone(30), phone(31), phone(32)]);
  });

  it('never hands the same contact to two concurrent reservations of the same audience', async () => {
    // Locked rows are skipped rather than shared, and whatever the first run commits falls inside
    // the second run's recency window — so the 20 available contacts are split, never duplicated.
    const audience = { include: { leadSources: ['LYF-WHL-DB'] }, limit: 20 };
    const [a, b] = await Promise.all([
      createRun({ batchSize: 20, labelPrefix: 'RunA', audience }),
      createRun({ batchSize: 20, labelPrefix: 'RunB', audience }),
    ]);
    const [ra, rb] = await Promise.all([reserveRun(ctx.app, a.id), reserveRun(ctx.app, b.id)]);
    expect(ra.reserved + rb.reserved).toBe(20);

    const overlap = await q<{ n: number }>(ctx.app, `
      select count(*)::int as n from (
        select m.contact_id from batch_members m join batches x on x.id = m.batch_id where x.run_id = $1
        intersect
        select m.contact_id from batch_members m join batches x on x.id = m.batch_id where x.run_id = $2) t`, [a.id, b.id]);
    expect(overlap[0]!.n).toBe(0);
    const total = await q<{ n: number }>(ctx.app, `select count(distinct contact_id)::int as n from batch_members m join batches x on x.id = m.batch_id where x.run_id in ($1, $2)`, [a.id, b.id]);
    expect(total[0]!.n).toBe(20);
  });

  it('a short chunk is contention, not exhaustion: the run keeps going until the audience is spent', async () => {
    // 20 LYF-WHL-DB contacts, reserved 20 at a time into one batch of 20 — the old loop stopped at
    // the first short chunk, which under SKIP LOCKED silently under-reserved.
    const run = await createRun({ batchSize: 20, labelPrefix: 'Deep', audience: { include: { leadSources: ['LYF-WHL-DB'] }, exclude: { recentlyContactedDays: null }, limit: 20 } });
    const held = await ctx.pool.connect();
    try {
      await held.query('begin');
      await held.query(`select id from contacts where phone_e164 = $1 for update`, [phone(25)]);
      const r = await reserveRun(ctx.app, run.id);
      expect(r.reserved).toBe(19);
      expect((await membersOf(run.id)).some((m) => m.phone_e164 === phone(25))).toBe(false);
    } finally {
      await held.query('rollback');
      held.release();
    }
  });

  describe('per-source quotas', () => {
    beforeEach(async () => {
      clearSupplyCache();
      await ctx.pool.query(`update contacts set lead_source = case when (ctid::text)::text is null then null else 'DB-A' end where phone_e164 like '%'`);
    });

    it('takes only its share from each data set and says what each can supply', async () => {
      await ctx.pool.query(`update contacts set lead_source = 'DB-A' where id in (select id from contacts order by id limit 6)`);
      await ctx.pool.query(`update contacts set lead_source = 'DB-B' where id in (select id from contacts order by id offset 6 limit 3)`);
      const res = await ctx.app.inject({
        method: 'POST', url: '/v1/audience/preview', headers: H,
        payload: { audience: { include: { leadSourceQuotas: [{ source: 'DB-A', limit: 4 }, { source: 'DB-B', limit: 5 }] }, exclude: { recentlyContactedDays: null } } },
      });
      expect(res.statusCode, res.body).toBe(200);
      const body = res.json();
      expect(body.selected).toBe(7);
      expect(body.breakdown.byLeadSource).toEqual(expect.arrayContaining([
        { value: 'DB-A', count: 4, available: expect.any(Number) }, { value: 'DB-B', count: 3, available: 3 },
      ]));
      // "available" is what the set can supply, not the 4 asked for: the screen used to show the 4.
      const dbA = (body.breakdown.byLeadSource as { value: string; available: number }[]).find((r) => r.value === 'DB-A')!;
      const eligible = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where lead_source = 'DB-A' and lifecycle = 'lead' and deleted_at is null and suppressed_at is null and phone_e164 is not null`);
      expect(dbA.available).toBe(eligible[0]!.n);
      expect(dbA.available).toBeGreaterThan(4);
      expect(body.advisories.some((a: { message: string }) => a.message.includes('DB-B can supply'))).toBe(true);
    });
    it('counts each data set on its own, so a big one cannot use up the count limit (4 Oct: 306 shown for 85,764)', async () => {
      await ctx.pool.query(`update contacts set lead_source = 'DB-B' where id in (select id from contacts order by id offset 6 limit 3)`);
      const cap = previewLimits.poolCap;
      previewLimits.poolCap = 5;
      try {
        const res = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: { include: { leadSourceQuotas: [{ source: 'DB-A', limit: 2 }, { source: 'DB-B', limit: 2 }] }, exclude: { recentlyContactedDays: null } } } });
        expect(res.statusCode, res.body).toBe(200);
        const by = new Map((res.json().breakdown.byLeadSource as { value: string; available: number }[]).map((r) => [r.value, r.available]));
        expect(by.get('DB-A')).toBe(5);
        expect(by.get('DB-B')).toBe(3);
      } finally { previewLimits.poolCap = cap; }
    });
    it('a data set set to 0 gives nobody, in the count and in the run', async () => {
      await ctx.pool.query(`update contacts set lead_source = 'DB-B' where id in (select id from contacts order by id offset 6 limit 3)`);
      const audience = { include: { leadSourceQuotas: [{ source: 'DB-A', limit: 0 }, { source: 'DB-B', limit: 2 }] }, exclude: { recentlyContactedDays: null } };
      const res = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience } });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().selected).toBe(2);
      const run = await createRun({ batchSize: 100, audience });
      await reserveRun(ctx.app, run.id);
      const got = await q<{ lead_source: string; n: number }>(ctx.app, `select c.lead_source, count(*)::int as n from batch_members m join batches b on b.id = m.batch_id join contacts c on c.id = m.contact_id where b.run_id = $1 group by 1`, [run.id]);
      expect(got).toEqual([{ lead_source: 'DB-B', n: 2 }]);
    });
    it('offers GD Personal Lead (no lead source) and WhatsApp enquiries (WABA-<number>) as data sets', async () => {
      await ctx.pool.query(`update contacts set lead_source = null where id in (select id from contacts order by id limit 4)`);
      await ctx.pool.query(`update contacts set lead_source = 'WABA-918163913112' where id in (select id from contacts order by id offset 4 limit 3)`);
      await ctx.pool.query(`update contacts set lead_source = 'WABA-918305432022' where id in (select id from contacts order by id offset 7 limit 2)`);
      await ctx.pool.query(`update contacts set lead_source = 'GD-Personal-DB' where id in (select id from contacts order by id offset 9 limit 2)`);
      const counts = await q<{ none: number; wa: number }>(ctx.app, `select count(*) filter (where lead_source is null and primary_lead_source is null and lifecycle = 'lead' and suppressed_at is null and phone_e164 is not null)::int as none,
        count(*) filter (where lead_source like 'WABA-%' and lifecycle = 'lead' and suppressed_at is null and phone_e164 is not null)::int as wa from contacts where deleted_at is null`);
      const { none, wa } = counts[0]!;
      expect(none).toBeGreaterThan(1);
      const audience = { include: { leadSourceQuotas: [{ source: '@gd-personal-lead', limit: 100 }, { source: '@whatsapp-enquiries', limit: 100 }, { source: 'WABA-918305432022', limit: 100 }] }, exclude: { recentlyContactedDays: null } };
      const res = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience } });
      expect(res.statusCode, res.body).toBe(200);
      const by = new Map((res.json().breakdown.byLeadSource as { value: string; available: number }[]).map((r) => [r.value, r.available]));
      // A WABA set also chosen by name keeps its own people; the group counts the rest once.
      expect(by.get('WABA-918305432022')).toBe(2);
      expect(by.get('@whatsapp-enquiries')).toBe(wa - 2);
      expect(by.get('@gd-personal-lead')).toBe(none);
      const run = await createRun({ batchSize: 100, audience });
      await reserveRun(ctx.app, run.id);
      const got = await q<{ src: string; n: number }>(ctx.app, `select coalesce(c.lead_source, '(none)') as src, count(*)::int as n from batch_members m join batches b on b.id = m.batch_id join contacts c on c.id = m.contact_id where b.run_id = $1 group by 1 order by 1`, [run.id]);
      expect(got.find((g) => g.src === '(none)')?.n).toBe(none);
      expect(got.filter((g) => g.src.startsWith('WABA-')).reduce((t, g) => t + g.n, 0)).toBe(wa);
      expect(got.some((g) => g.src === 'GD-Personal-DB' || g.src === 'DB-A')).toBe(false);
    });
    it('takes numbers for many data sets at once (more than the old limit of 50)', async () => {
      const quotas = Array.from({ length: 60 }, (_, i) => ({ source: i === 0 ? 'DB-A' : `DB-EMPTY-${i}`, limit: 10 }));
      const res = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience: { include: { leadSourceQuotas: quotas }, exclude: { recentlyContactedDays: null } } } });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().selected).toBe(10);
    });
    it('reserves each share separately, and one short source does not eat another', async () => {
      await ctx.pool.query(`update contacts set lead_source = 'DB-A' where id in (select id from contacts order by id limit 6)`);
      await ctx.pool.query(`update contacts set lead_source = 'DB-B' where id in (select id from contacts order by id offset 6 limit 3)`);
      const run = await ctx.app.inject({
        method: 'POST', url: '/v1/batch-runs', headers: H,
        payload: { batchSize: 100, audience: { include: { leadSourceQuotas: [{ source: 'DB-A', limit: 4 }, { source: 'DB-B', limit: 5 }] }, exclude: { recentlyContactedDays: null } } },
      });
      expect(run.statusCode, run.body).toBe(201);
      await reserveRun(ctx.app, run.json().id as string);
      const members = await q<{ lead_source: string; n: number }>(ctx.app,
        `select c.lead_source, count(*)::int as n from batch_members bm
         join batches b on b.id = bm.batch_id join contacts c on c.id = bm.contact_id
         where b.run_id = $1 group by 1 order by 1`, [run.json().id]);
      expect(members).toEqual([{ lead_source: 'DB-A', n: 4 }, { lead_source: 'DB-B', n: 3 }]);
    });

  });
});
