import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { createConnection, q, runJob, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { allocateData, type SetStats } from '../src/modules/planner/data.js';
import { allocateWaba, numberHistory } from '../src/modules/planner/waba.js';
import { planSettings } from '../src/modules/planner/schemas.js';
import { activeOn, type Rule } from '../src/modules/planner/rules.js';
import { autoPlan } from '../src/modules/planner/auto.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const set = (source: string, o: Partial<SetStats>): SetStats => ({ source, contacts: 0, available: 0, payers: 0, revenue90: 0, sent: 0, pending: 0, registered: 0, lastUsed: null, sent60: 0, sales60: 0, ...o });
const rule = (kind: 'data' | 'waba', target: string, action: Rule['action'], value: number | null = null): Rule =>
  ({ id: target, kind, target, action, value, note: null, until: null, createdBy: null, createdAt: new Date() });

describe('data suggestion (the owner\'s way)', () => {
  const st = planSettings.parse({ targetDate: '2026-10-05', total: 10_000, testSize: 1000 });
  it('sales first (13 Oct 2026): sets that sold from their sends are proven, registrations alone only earn a test, no sale from 20,000 sends rests a set', () => {
    const rows = allocateData([
      set('SELLS60', { contacts: 40_000, available: 1_500, sent60: 20_000, sales60: 6, sent: 20_000, registered: 40 }),            // 6 sales from 20,000: proven, everything it has
      set('SMALL-SELLS', { contacts: 5_000, available: 4_000, sent60: 3_000, sales60: 2 }),                                       // proven by a small send: steps up, a tenth of the day at most
      set('REGISTERS-NO-SALES', { contacts: 100_000, available: 60_000, sent60: 25_000, sales60: 0, sent: 25_000, registered: 225 }), // 9 per 1,000 registrations, no sale from 25,000: rests
      set('REGISTERS-SMALL', { contacts: 10_000, available: 8_000, sent60: 4_000, sales60: 0, sent: 4_000, registered: 36 }),       // registers well, no sale yet: another test
      set('HISTORY', { contacts: 20_000, available: 15_000, payers: 15, revenue90: 50_000 }),                                     // sold before, not sent lately: share by sales
      set('NEW', { contacts: 5_000, available: 5_000 }),
      set('TINY', { contacts: 40, available: 40 }),
    ], [], st);
    const by = new Map(rows.map((r) => [r.source, r]));
    // Proven sets: a tenth of the day each first, then more (best rate first) because the day is short.
    expect(by.get('SELLS60')).toMatchObject({ tier: 'proven', take: 1_500, use: true });
    expect(by.get('SELLS60')!.reason).toContain('6 sales from 20,000 sent in 60 days (0.30 per 1,000)');
    expect(by.get('SMALL-SELLS')).toMatchObject({ tier: 'proven', take: 4_000 });
    expect(by.get('SMALL-SELLS')!.reason).toContain('3,000 more as the day was short');
    expect(by.get('REGISTERS-NO-SALES')).toMatchObject({ tier: 'rest', take: 0, use: false });
    expect(by.get('REGISTERS-NO-SALES')!.reason).toContain('No sales from 25,000 sent in 60 days, whatever it registers');
    // Tests come first, within the day's test budget (5,000 by default): both fit here.
    expect(by.get('REGISTERS-SMALL')).toMatchObject({ tier: 'test', take: 1_000 });
    expect(by.get('REGISTERS-SMALL')!.reason).toContain('Registers well');
    expect(by.get('NEW')).toMatchObject({ tier: 'test', take: 1_000 });
    expect(by.get('TINY')).toMatchObject({ tier: 'rest', take: 0 });
    expect(by.get('HISTORY')).toMatchObject({ tier: 'sales', take: 10_000 - 1_500 - 4_000 - 1_000 - 1_000 });
    // With a 1,000 test budget only the better-looking set gets a slot; the untried one waits.
    const tight = allocateData([set('REGISTERS-SMALL', { contacts: 10_000, available: 8_000, sent60: 4_000, sales60: 0, sent: 4_000, registered: 36 }), set('NEW', { contacts: 5_000, available: 5_000 })], [], planSettings.parse({ targetDate: '2026-10-05', total: 10_000, testSize: 1000, testBudget: 1000 }));
    expect(tight.find((r) => r.source === 'NEW')).toMatchObject({ tier: 'test', take: 0, use: false });
    expect(tight.find((r) => r.source === 'NEW')!.reason).toContain("the day's test slots are full");
    // Sales from many sends but at a poor rate (4 from 1,03,000) is not "proven": it shares by sales like any set that sold before.
    const poor = allocateData([set('NO-SOURCE', { contacts: 200_000, available: 99_000, sent60: 103_000, sales60: 4, payers: 400 }), set('DZ', { contacts: 70_000, available: 60_000, sent60: 69_000, sales60: 5 })], [], st);
    expect(poor.find((r) => r.source === 'NO-SOURCE')).toMatchObject({ tier: 'sales', take: 1_000 });
    expect(poor.find((r) => r.source === 'DZ')).toMatchObject({ tier: 'proven', take: 9_000 });
    expect(rows.reduce((t, r) => t + r.take, 0)).toBe(10_000);
    // An untried set still gets its test even when a proven set could fill the day; the proven set takes the rest.
    const full = allocateData([set('BIG', { contacts: 40_000, available: 30_000, sent60: 30_000, sales60: 9 }), set('UNTRIED', { contacts: 5_000, available: 5_000 })], [], st);
    expect(full.find((r) => r.source === 'UNTRIED')).toMatchObject({ tier: 'test', take: 1_000 });
    expect(full.find((r) => r.source === 'BIG')).toMatchObject({ tier: 'proven', take: 9_000 });
  });
  it('fills the day from rested sets, best first, when the better sets run out (13 Oct 2026)', () => {
    const rows = allocateData([
      set('GOOD', { contacts: 30_000, available: 2_000, sent60: 25_000, sales60: 3 }),              // proven by sales, only 2,000 left
      set('REST-A', { contacts: 40_000, available: 20_000, sent: 4_000, registered: 13 }),          // 3.3 per 1,000: rested, but the best of the rest
      set('REST-B', { contacts: 60_000, available: 50_000, sent: 10_000, registered: 10 }),         // 1.0 per 1,000
      set('REST-C', { contacts: 112_000, available: 30_000, payers: 0 }),                           // 0 payers in 1,12,000 people
    ], [], planSettings.parse({ targetDate: '2026-10-13', total: 5_000, testSize: 1000 }));
    const by = new Map(rows.map((r) => [r.source, r]));
    expect(by.get('GOOD')).toMatchObject({ tier: 'proven', take: 2_000 });
    // A tenth of the day each (500), then the best of them gives the rest.
    expect(by.get('REST-A')).toMatchObject({ tier: 'fill', take: 2_000, use: true });
    expect(by.get('REST-B')).toMatchObject({ tier: 'fill', take: 500 });
    expect(by.get('REST-C')).toMatchObject({ tier: 'fill', take: 500 });
    expect(by.get('REST-A')!.reason).toContain('taken to fill the day');
    expect(rows.reduce((t, r) => t + r.take, 0)).toBe(5_000);
    // Enough good data: rested sets stay resting.
    const full = allocateData([set('GOOD', { contacts: 30_000, available: 9_000, sent60: 25_000, sales60: 3 }), set('REST-A', { contacts: 40_000, available: 20_000, sent: 4_000, registered: 13 })], [], planSettings.parse({ targetDate: '2026-10-13', total: 5_000, testSize: 1000 }));
    expect(full.find((r) => r.source === 'REST-A')).toMatchObject({ tier: 'rest', take: 0, use: false });
  });

  it('steps a set proven by a small send up to three times that send, and only gives more when the day is short', () => {
    const big = planSettings.parse({ targetDate: '2026-10-05', total: 100_000, testSize: 1000 });
    const other = set('OTHER', { contacts: 300_000, available: 200_000, sent60: 50_000, sales60: 30 });   // 0.6 per 1,000: the stronger set
    const rows = allocateData([set('TESTED', { contacts: 35_000, available: 31_000, sent60: 1_130, sales60: 2, sent: 1_130, registered: 13 }), other, set('NEW', { contacts: 9_000, available: 9_000 })], [], big);
    // OTHER's rate is better, so it takes the shortfall; TESTED keeps three times its 1,130.
    expect(rows.find((r) => r.source === 'TESTED')).toMatchObject({ tier: 'proven', take: 3_390 });
    expect(rows.find((r) => r.source === 'OTHER')!.take).toBe(100_000 - 3_390 - 1_000);
    // Alone on a short day, a proven set gives everything it has.
    const later = allocateData([set('VM', { contacts: 89_000, available: 79_197, sent60: 6_906, sales60: 2 })], [], big);
    expect(later[0]).toMatchObject({ tier: 'proven', take: 79_197 });
    expect(later[0]!.reason).toContain('69,197 more as the day was short');
    expect(allocateData([set('GD', { contacts: 108_000, available: 26_000, sent60: 74_798, sales60: 20 })], [], big)[0]!.take).toBe(26_000);
  });
  it('follows rules: never, always and a maximum', () => {
    const rows = allocateData([
      set('A', { contacts: 2_000, available: 900, payers: 8 }),
      set('B', { contacts: 5_000, available: 5_000 }),
      set('C', { contacts: 20_000, available: 15_000, payers: 15 }),
    ], [rule('data', 'A', 'never'), rule('data', 'B', 'always', 3000), rule('data', 'C', 'max', 2000)], st);
    const by = new Map(rows.map((r) => [r.source, r]));
    expect(by.get('A')).toMatchObject({ tier: 'rule', take: 0, use: false });
    expect(by.get('B')).toMatchObject({ tier: 'rule', take: 3000 });
    expect(by.get('C')!.take).toBe(2000);
    expect(by.get('C')!.reason).toContain('your max');
  });
});

describe('WABA suggestion (the owner\'s rules, 6 Oct 2026)', () => {
  const st = planSettings.parse({ targetDate: '2026-10-05', total: 16_000 });
  const h = (number: string, lastUsed: string, rating: string, batchesToday = 0) => ({ number, lastUsed, daysUsed: 1, rating, limit: '100K', sent: 3000, delivered: 2900, read: 1000, batchesToday });
  const p = (number: string, o: Partial<{ bm: string; limit: string; quality: string; qualitySource: 'meta' | 'sheet'; sheetQuality: string; excludedReason: string }> = {}) =>
    ({ number, platform: 'wa.team', limit: '100K', bm: 'BM14', quality: null, qualitySource: null, excludedReason: null, ...o });

  it('fresh GREEN first (4), then rested GREEN, then rested RED (3); yesterday\'s number rests (29 Oct 2026); never excluded ones', () => {
    const pool = [
      p('+91FRESHG', { quality: 'GREEN', qualitySource: 'meta' }), p('+91RESTG', { quality: 'GREEN' }), p('+91RESTR', { quality: 'RED' }),
      p('+91YDAY', { quality: 'RED' }), p('+91CROSS', { quality: 'GREEN', excludedReason: 'Marked ❌ in the sheet' }), p('+91NEVER', { quality: 'GREEN' }),
      p('+91FRESHR', { quality: 'RED' }),
    ];
    const history = [h('+91RESTG', '2026-10-02', 'RED'), h('+91RESTR', '2026-10-03', 'GREEN'), h('+91YDAY', '2026-10-04', 'RED')];
    const rows = allocateWaba(pool, history, [rule('waba', '+91NEVER', 'never')], st);
    const by = new Map(rows.map((r) => [r.number, r]));
    // Meta's live rating wins over the last send's: RESTG is GREEN now, RESTR RED now.
    // Two days ago's number (RESTR, 3 Oct) comes back before the longer-rested one (RESTG, 2 Oct): the owner's rotation.
    expect(rows.filter((r) => r.use).map((r) => [r.number, r.batches])).toEqual([['+91FRESHG', 4], ['+91RESTR', 3], ['+91RESTG', 4], ['+91FRESHR', 3]]);
    expect(by.get('+91FRESHG')).toMatchObject({ bm: 'BM14', rating: 'GREEN', ratingSource: 'meta' });
    expect(by.get('+91YDAY')).toMatchObject({ use: false, reason: 'Sent yesterday (04 Oct): rests today; the run is cut instead' });
    expect(by.get('+91CROSS')).toMatchObject({ use: false, reason: 'Marked ❌ in the sheet' });
    expect(by.get('+91NEVER')!.reason).toContain('Your rule');
    // Meta's live GREEN wins over the sheet's RED, and the plan says both (8 Oct 2026).
    const both = allocateWaba([p('+91MG', { quality: 'GREEN', qualitySource: 'meta', sheetQuality: 'RED' })], [], [], st);
    expect(both[0]).toMatchObject({ use: true, batches: 4 });
    expect(both[0]!.reason).toContain('GREEN (Meta, live; sheet says RED)');
    // YELLOW rests until it is GREEN again, even when it would be fresh.
    const y = allocateWaba([p('+91YEL', { quality: 'YELLOW', qualitySource: 'meta' }), p('+91GRN', { quality: 'GREEN' })], [], [], st);
    expect(y.find((r) => r.number === '+91YEL')).toMatchObject({ use: false, reason: 'YELLOW (Meta, live): resting until it is GREEN again' });
  });

  it('uses BM11 again, GREEN numbers only, 4 batches at most even with a rule (3 Nov 2026)', () => {
    const pool = [p('+91B11G', { bm: 'BM11', quality: 'GREEN' }), p('+91B11X', { bm: 'BM11', quality: 'GREEN' }), p('+91B11R', { bm: 'BM11', quality: 'RED' }), p('+91B11N', { bm: 'BM11' }), p('+91B14R', { quality: 'RED' })];
    const by = new Map(allocateWaba(pool, [], [rule('waba', '+91B11X', 'batches', 6)], st).map((r) => [r.number, r]));
    expect(by.get('+91B11G')).toMatchObject({ use: true, batches: 4 });
    expect(by.get('+91B11X')).toMatchObject({ use: true, batches: 4 });
    expect(by.get('+91B11G')!.reason).toContain('BM11: GREEN only, 4 batches at most');
    expect(by.get('+91B11R')).toMatchObject({ use: false, reason: 'BM11: GREEN numbers only for now (back from a ban), this one is RED' });
    expect(by.get('+91B11N')).toMatchObject({ use: false, reason: 'BM11: GREEN numbers only for now (back from a ban), this one is not rated' });
    expect(by.get('+91B14R')).toMatchObject({ use: true, batches: 3 });
  });

  it('rests a spam-struck number until its end date, then gives it its batches rule (7 Oct 2026)', () => {
    const rules = [{ ...rule('waba', '+918936158261', 'never'), until: '2027-01-07' }, rule('waba', '+918936158261', 'batches', 2)];
    const pool = [p('+918936158261', { bm: 'NS2', quality: 'GREEN' }), p('+91OTHER', { quality: 'GREEN' })];
    const on = (date: string) => allocateWaba(pool, [], activeOn(rules, date), planSettings.parse({ targetDate: date, total: 10_000 })).find((r) => r.number === '+918936158261');
    expect(on('2026-10-08')).toMatchObject({ use: false, batches: 0 });
    expect(on('2026-10-08')!.reason).toContain('Your rule: never use');
    expect(on('2027-01-06')).toMatchObject({ use: false });
    expect(on('2027-01-07')).toMatchObject({ use: true, batches: 2 });
  });

  it('for an evening webinar, the morning\'s numbers do not go again and their BMs have less room (15 Oct 2026)', () => {
    const day = planSettings.parse({ targetDate: '2026-10-15', webinarTime: '06 PM', total: 12_000 });
    const pool = ['+91A', '+91B', '+91C', '+91D'].map((n) => p(n, { bm: 'BM29', limit: '10K', quality: 'GREEN' }));
    // A and B sent 2 and 3 batches this morning: BM29's 7 for the day leave 2, so C gets 2 and D nothing.
    const rows = allocateWaba([...pool, p('+91E', { bm: 'BM14', quality: 'GREEN' })], [h('+91A', '2026-10-15', 'GREEN', 2), h('+91B', '2026-10-15', 'GREEN', 3)], [], day);
    const by = new Map(rows.map((r) => [r.number, r]));
    expect(by.get('+91A')).toMatchObject({ use: false, batches: 0 });
    expect(by.get('+91A')!.reason).toBe('Sent today already (2 batches): a number sends once a day');
    expect(by.get('+91C')).toMatchObject({ use: true, batches: 2 });
    expect(by.get('+91D')).toMatchObject({ use: false });
    expect(by.get('+91D')!.reason).toContain('BM29 is at 75%');
    expect(by.get('+91E')).toMatchObject({ use: true, batches: 4 });
  });

  it('keeps each BM at 75% of its daily limit', () => {
    const pool = ['+91A', '+91B', '+91C'].map((n) => p(n, { bm: 'BM29', limit: '10K', quality: 'GREEN' }));
    const rows = allocateWaba([...pool, p('+91D', { bm: 'BM14', quality: 'RED' }), p('+91E', { bm: 'BM14', quality: 'RED' })], [], [], planSettings.parse({ targetDate: '2026-10-05', total: 12_000 }));
    const by = new Map(rows.map((r) => [r.number, r]));
    // 10K × 75% = 7,500 → 7 batches across BM29's numbers.
    expect(['+91A', '+91B', '+91C'].map((n) => [by.get(n)!.use, by.get(n)!.use ? by.get(n)!.batches : 0])).toEqual([[true, 4], [true, 3], [false, 0]]);
    expect(by.get('+91C')!.reason).toContain('BM29 is at 75%');
    expect(rows.filter((r) => r.use).reduce((t, r) => t + r.batches, 0)).toBe(12);
  });
});

describe('planner routes', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  let wabaRanges: string[] = [];
  let wabaUsingWrites: { url: string; values: unknown[][] }[] = [];
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct-file', privateKey } });
    await seedContacts(ctx.app, 3000);
    await q(ctx.app, `update contacts set name = 'Lead Person'`);
    const ids = (await q<{ id: string }>(ctx.app, 'select id from contacts order by phone_e164')).map((r) => r.id);
    const tag = (from: number, to: number, src: string | null) => q(ctx.app, `update contacts set lead_source = $1 where id = any($2)`, [src, ids.slice(from, to)]);
    await tag(0, 300, 'PROVEN-DB'); await tag(300, 2700, 'SALES-DB'); await tag(2700, 2850, 'NEW-DB'); await tag(2850, 2950, 'NEVER-DB'); await tag(2950, 3000, null);
    const pay = (i: number) => q(ctx.app, `insert into payments (id, contact_id, provider, amount, currency, status, paid_at) values (gen_random_uuid(), $1, 'razorpay', 5999, 'INR', 'captured', now() - interval '10 days')`, [ids[i]]);
    for (const i of [1, 2, 3, 400, 401, 402, 403, 404]) await pay(i);
    wabaRanges = []; wabaUsingWrites = [];
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      const url = decodeURIComponent(req.url);
      if (url.includes('/oct-file?fields=')) return json(200, { spreadsheetId: 'oct-file', sheets: [{ properties: { title: 'WABA Using', sheetId: 7, index: 3, gridProperties: { rowCount: 35 } } }] });
      if (url.includes("'WABA Using'!A3") && req.method === 'PUT') { wabaUsingWrites.push({ url, values: JSON.parse(req.body).values }); return json(200, {}); }
      if (url.includes("'WABA Using'!A3:B")) return json(200, { values: Array.from({ length: 12 }, () => ['3', '918053388517']) });
      if (url.includes("'WABA Details'")) {
        wabaRanges.push(...[...url.matchAll(/'WABA Details'!([A-Z0-9:]+)/g)].map((m) => m[1]!));
        if (url.includes('!1:1')) return json(200, { valueRanges: [{ values: [['WABA No', "WABA / Channel ID's", 'WABA ID', 'Access Tokens', 'WABA Limit', 'WABA Platform']] }] });
        return json(200, { valueRanges: [
          { values: [['918116154423'], ['918116154424'], ['919407421175'], ['918053388518'], ['918053388519']] },
          { values: [['10K'], ['10K'], ['10K'], ['100K'], ['100K']] },
          { values: [['Wa.Team'], ['Wa.Team'], ['Wa.Team'], ['Wa.Team'], ['Wa.Cloud']] },
        ] });
      }
      return json(404, {});
    });
  });

  const build = async (payload: Record<string, unknown> = {}) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/planner/plans', headers: bearer(admin), payload: { targetDate: '2026-10-05', total: 1000, testSize: 100, batchSize: 100, ...payload } });
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json()).toMatchObject({ status: 'building', sheetTab: '05-10-2026 - 11 AM' });
    await runJob(ctx.app, QUEUES.plannerSuggest, { planId: r.json().id, jobId: r.json().jobId });
    return (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${r.json().id}`, headers: bearer(admin) })).json();
  };

  it('suggests, takes feedback as rules, and makes the run exactly as planned', async () => {
    const never = await ctx.app.inject({ method: 'POST', url: '/v1/planner/rules', headers: bearer(admin), payload: { kind: 'data', target: 'NEVER-DB', action: 'never', note: 'bad data' } });
    expect(never.statusCode, never.body).toBe(201);
    const plan = await build();
    expect(plan.status, plan.error).toBe('ready');
    const by = new Map((plan.dataRows as { source: string; take: number; tier: string; use: boolean }[]).map((r) => [r.source, r]));
    // Sold 3 of 300 all time but not sent in the last 60 days: shares the day by sales, not "proven" (sales first, 13 Oct 2026).
    expect(by.get('PROVEN-DB')).toMatchObject({ tier: 'sales', use: true });
    expect(by.get('PROVEN-DB')!.take).toBeGreaterThanOrEqual(100);
    expect(by.get('NEW-DB')).toMatchObject({ tier: 'test', take: 100 });
    expect(by.get('NEVER-DB')).toMatchObject({ tier: 'rule', take: 0, use: false });
    expect(by.get('SALES-DB')).toMatchObject({ tier: 'sales', use: true });
    expect([...by.values()].reduce((t, r) => t + r.take, 0)).toBe(1000);
    expect(plan.facts).toMatchObject({ wabaPool: 5, batchesNeeded: 10, wabaError: null });
    // Only the number, limit and platform columns are read: never the access tokens in column D.
    expect(wabaRanges).toEqual(['1:1', 'A2:A', 'E2:E', 'F2:F']);
    expect((plan.wabaRows as { use: boolean; batches: number }[]).filter((r) => r.use).reduce((t, r) => t + r.batches, 0)).toBe(10);

    const edit = await ctx.app.inject({ method: 'PATCH', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin), payload: {
      dataRows: [{ source: 'SALES-DB', take: 500, use: true, note: 'a bit less' }, { source: '@gd-personal-lead', take: 50, use: true }],
      wabaRows: [{ number: '+918053388519', batches: 0, use: false, note: 'Wa.Cloud' }],
    } });
    expect(edit.statusCode, edit.body).toBe(200);
    const rows = edit.json().dataRows as { source: string; take: number; tier: string; note: string | null }[];
    expect(rows.find((r) => r.source === 'SALES-DB')).toMatchObject({ take: 500, note: 'a bit less' });
    expect(rows.find((r) => r.source === '@gd-personal-lead')).toMatchObject({ take: 50 });

    const use = await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/use`, headers: bearer(admin) });
    expect(use.statusCode, use.body).toBe(201);
    const [run] = await q<{ sheet_tab: string; label_suffix: string; export_target: string; audience: { include: { leadSourceQuotas: { source: string; limit: number }[] }; exclude: { recentlyContactedDays: number; nameHasSpecialCharacters: boolean } } }>(ctx.app,
      'select sheet_tab, label_suffix, export_target, audience from batch_runs where id = $1', [use.json().runId]);
    expect(run).toMatchObject({ sheet_tab: '05-10-2026 - 11 AM', label_suffix: '05-10-2026', export_target: 'sheet' });
    expect(run!.audience.include.leadSourceQuotas).toEqual(expect.arrayContaining([{ source: 'PROVEN-DB', limit: by.get('PROVEN-DB')!.take }, { source: 'SALES-DB', limit: 500 }, { source: 'NEW-DB', limit: 100 }, { source: '@gd-personal-lead', limit: 50 }]));
    // Strongest first (10 payers per 1,000 before 2 per 1,000 before none), so they get the first batches.
    expect(run!.audience.include.leadSourceQuotas.map((x) => x.source).slice(0, 2)).toEqual(['PROVEN-DB', 'SALES-DB']);
    expect(run!.audience.exclude).toMatchObject({ recentlyContactedDays: 7, nameHasSpecialCharacters: true });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/use`, headers: bearer(admin) })).statusCode).toBe(409);

    // The numbers went into WABA Using: batches in A, number in B, from row 3; the old list's leftover rows emptied.
    expect(wabaUsingWrites).toHaveLength(1);
    expect(wabaUsingWrites[0]!.url).toContain("'WABA Using'!A3?valueInputOption=RAW");
    const usedWaba = (plan.wabaRows as { number: string; use: boolean; batches: number }[]).filter((r) => r.use && r.batches > 0 && r.number !== '+918053388519');
    expect(wabaUsingWrites[0]!.values.slice(0, usedWaba.length)).toEqual(usedWaba.map((r) => [r.batches, Number(r.number.slice(1))]));
    expect(wabaUsingWrites[0]!.values.slice(usedWaba.length)).toEqual(Array.from({ length: 12 - usedWaba.length }, () => ['', '']));
    expect(wabaUsingWrites[0]!.values.every((r) => r.length === 2)).toBe(true);
    const after = (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin) })).json();
    expect(after.facts.wabaSheet).toMatchObject({ written: usedWaba.length, error: null });
    // Used: data sets are fixed, WABA numbers can still change and be picked again.
    expect((await ctx.app.inject({ method: 'PATCH', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin), payload: { dataRows: [{ source: 'SALES-DB', take: 10, use: true }] } })).statusCode).toBe(409);
    const wabaEdit = await ctx.app.inject({ method: 'PATCH', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin), payload: { wabaRows: [{ number: '+918053388518', batches: 2, use: true, note: 'swap' }] } });
    expect(wabaEdit.statusCode, wabaEdit.body).toBe(200);
    expect(wabaEdit.json().wabaRows.find((r: { number: string }) => r.number === '+918053388518')).toMatchObject({ batches: 2, use: true, note: 'swap' });
    // Picking again runs in the background (8 Oct 2026: a ~30 s live check outlasted the browser); a second press meanwhile is refused.
    const re = await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/waba-resuggest`, headers: bearer(admin) });
    expect(re.statusCode, re.body).toBe(202);
    expect(re.json().facts.wabaBuilding).toBe(true);
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/waba-resuggest`, headers: bearer(admin) })).statusCode).toBe(409);
    await runJob(ctx.app, QUEUES.plannerWabaResuggest, { planId: plan.id });
    const picked = (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin) })).json();
    expect(picked.facts).toMatchObject({ wabaBuilding: false, wabaError: null });
    expect(picked.wabaRows.filter((r: { use: boolean }) => r.use).length).toBeGreaterThan(0);
    const again = await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/waba-sheet`, headers: bearer(admin) });
    expect(again.statusCode, again.body).toBe(200);
    expect(wabaUsingWrites).toHaveLength(2);
    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${plan.id}/waba.csv`, headers: bearer(admin) });
    expect(csv.statusCode).toBe(200);
    const lines = csv.body.trim().split('\n');
    expect(lines[0]).toBe('Batch,WABA Number,Limit,Rating');
    expect(lines.length - 1).toBe((picked.wabaRows as { use: boolean; batches: number }[]).filter((r) => r.use).reduce((t, r) => t + r.batches, 0));
  });

  it('judges a data set by who registered after an earlier run, and waits on a run too new to judge', async () => {
    const members = await q<{ id: string; phone_e164: string }>(ctx.app, `select id, phone_e164 from contacts where lead_source = 'SALES-DB' order by phone_e164 limit 1200`);
    const mk = async (hoursAgo: number, rows: { id: string; phone_e164: string }[]) => {
      const [run] = await q<{ id: string }>(ctx.app, `insert into batch_runs (id, batch_size, status, created_at) values (gen_random_uuid(), 1000, 'exported', now() - $1 * interval '1 hour') returning id`, [hoursAgo]);
      const [b] = await q<{ id: string }>(ctx.app, `insert into batches (id, run_id, seq, label) values (gen_random_uuid(), $1, 1, $2) returning id`, [run!.id, `B-${hoursAgo}`]);
      await q(ctx.app, `insert into batch_members (batch_id, contact_id, phone_e164) select $1, unnest($2::uuid[]), unnest($3::text[])`, [b!.id, rows.map((r) => r.id), rows.map((r) => r.phone_e164)]);
    };
    await mk(72, members);
    await mk(5, (await q<{ id: string; phone_e164: string }>(ctx.app, `select id, phone_e164 from contacts where lead_source = 'NEW-DB' limit 50`)));
    // 12 of the 1,200 registered within a day of the run; one registered before it, which does not count.
    const stamp = (hoursAgo: number) => { const d = new Date(Date.now() - hoursAgo * 3_600_000 + 330 * 60_000); const p = (n: number) => String(n).padStart(2, '0');
      return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00`; };
    const regs = [...members.slice(0, 12).map((m) => [stamp(60), m.phone_e164.slice(1)]), [stamp(80), members[20]!.phone_e164.slice(1)]];
    restoreFetch();
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      const url = decodeURIComponent(req.url);
      if (url.includes("'Master Leads Data'")) return json(200, { valueRanges: [{ values: regs.map((r) => [r[0]]) }, { values: regs.map((r) => [r[1]]) }] });
      return json(403, {});
    });
    // Two of the 1,200 bought within a week of being sent: that, not the registrations, is what makes the set proven.
    for (const m of members.slice(0, 2)) await q(ctx.app, `insert into payments (id, contact_id, provider, amount, currency, status, paid_at) values (gen_random_uuid(), $1, 'razorpay', 5999, 'INR', 'captured', now() - interval '2 days')`, [m.id]);
    const plan = await build();
    expect(plan.status, plan.error).toBe('ready');
    const by = new Map((plan.dataRows as { source: string; tier: string; reason: string; stats: { regPer1000: number | null; sent: number; sent60: number; sales60: number } }[]).map((r) => [r.source, r]));
    expect(by.get('SALES-DB')).toMatchObject({ tier: 'proven', stats: { sent: 1200, regPer1000: 10, sent60: 1200, sales60: 2 } });
    expect(by.get('SALES-DB')!.reason).toContain('2 sales from 1,200 sent in 60 days');
    expect(by.get('NEW-DB')!.reason).toContain('registrations not in yet');
  });

  it('knows yesterday\'s senders from the CRM\'s own message records before the sender log is synced (8 Oct 2026)', async () => {
    const phones = ['+91 81161 54466', '+91 81161 54467', '+91 81161 54468', '+91 81161 54473'];
    const conns = [];
    for (const [i, p] of phones.entries()) {
      const c = await createConnection(ctx.app, bearer(admin), `Sender ${i}`, `pn-${i}`);
      await q(ctx.app, `update whatsapp_connections set display_phone = $2 where id = $1`, [c.id, p]);
      conns.push(c.id);
    }
    // 600 messages in a day is a batch sender; 20 is a reminder flow. Three senders make 4 Oct a campaign day.
    const seed = (conn: string, day: string, n: number, tag: string) => q(ctx.app, `insert into external_messages (wamid, phone_e164, status, sent_at, last_event_at, connection_id)
      select 'w-${tag}-' || g, '+91${tag.length}0000' || lpad(g::text, 6, '0'), (case when g <= 500 then 'delivered' else 'read' end)::recipient_status, $2::timestamptz, now(), $1 from generate_series(1, $3::int) g`, [conn, `${day} 09:00+05:30`, n]);
    await seed(conns[0]!, '2026-10-04', 600, 'a');
    await seed(conns[1]!, '2026-10-04', 600, 'bb');
    await seed(conns[2]!, '2026-10-04', 600, 'ccc');
    await seed(conns[3]!, '2026-10-04', 20, 'dddd');
    // One number alone sending 600 (9 Oct 2026: an LEC channel's reminders) is not a campaign day.
    await seed(conns[3]!, '2026-10-02', 600, 'eeeee');
    const { history, logMissingFor } = await numberHistory(ctx.app, '2026-10-05');
    expect(history.map((h) => [h.number, h.lastUsed, h.sent, h.delivered, h.read, h.batchesToday]).sort()).toEqual([
      ['+918116154466', '2026-10-04', 600, 600, 100, 0], ['+918116154467', '2026-10-04', 600, 600, 100, 0], ['+918116154468', '2026-10-04', 600, 600, 100, 0]]);
    expect(logMissingFor).toEqual(['2026-10-04']);
    // The same three send again on the morning of the 5th: for an evening plan that day they count as used today.
    await seed(conns[0]!, '2026-10-05', 600, 'f');
    await seed(conns[1]!, '2026-10-05', 600, 'gg');
    await seed(conns[2]!, '2026-10-05', 600, 'hhh');
    const evening = await numberHistory(ctx.app, '2026-10-05');
    expect(evening.history.find((h) => h.number === '+918116154466')).toMatchObject({ lastUsed: '2026-10-05', daysUsed: 2, batchesToday: 1 });
    const plan = await build();
    expect(plan.facts.wabaHistoryNote).toContain('no rows for 04-10-2026');
  });

  it('builds today\'s plan by itself at 04:30 unless one exists (8 Oct 2026)', async () => {
    const got = await ctx.app.inject({ method: 'GET', url: '/v1/planner/auto', headers: bearer(admin) });
    expect(got.json()).toEqual({ time: 'every hour at :35', settings: { enabled: true, webinarTime: '11 AM', total: 100_000, skipDays: 7, testSize: 1000, testBudget: 5000, batchSize: 1000, warmYesDays: 0, warmAttendedDays: 0, warmShare: 100, warmRestDays: 1 }, lastRun: null });
    const saved = await ctx.app.inject({ method: 'PUT', url: '/v1/planner/auto', headers: bearer(admin), payload: { enabled: true, webinarTime: '11 AM', total: 50_000, skipDays: 20, testSize: 500, batchSize: 1000 } });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().settings.total).toBe(50_000);
    // The scheduler sheet is unreadable here (404), so today's fallback time is used and the run says so.
    const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(Date.UTC(y, mo - 1, d, h, mi) - 330 * 60_000);
    const first = await autoPlan(ctx.app, at(2026, 10, 5, 4, 35));
    expect(first).toMatchObject({ sheetTab: '05-10-2026 - 11 AM', skipped: null, error: null });
    expect(first.note).toContain('could not be read');
    const plan = (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${first.planId}`, headers: bearer(admin) })).json();
    expect(plan).toMatchObject({ status: 'building', sheetTab: '05-10-2026 - 11 AM', settings: { total: 50_000, testSize: 500, targetDate: '2026-10-05' } });
    // An hour later: the existing plan is kept, and the page can see why nothing was made.
    expect(await autoPlan(ctx.app, at(2026, 10, 5, 5, 35))).toMatchObject({ planId: first.planId, skipped: 'A plan for 05-10-2026 - 11 AM already exists', removed: 0 });
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/planner/auto', headers: bearer(admin) })).json().lastRun).toMatchObject({ skipped: expect.stringContaining('already exists') });
    // The next day, the unused automatic plan is removed (12 Oct 2026); a hand-made one for the same day is not.
    const mine = await ctx.app.inject({ method: 'POST', url: '/v1/planner/plans', headers: bearer(admin), payload: { targetDate: '2026-10-05', webinarTime: '07 PM', total: 1000, testSize: 100, batchSize: 100 } });
    // With the Current Webinar tab readable, its date and time are used (6 Oct, 6:30 PM), whatever the setting says.
    const ist = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h, mi) - 330 * 60_000;
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const stamp = (ms: number) => { const x = new Date(ms + 330 * 60_000); return `${x.getUTCDate()}-${mon[x.getUTCMonth()]}-${String(x.getUTCFullYear()).slice(2)} ${String(x.getUTCHours()).padStart(2, '0')}:${String(x.getUTCMinutes()).padStart(2, '0')}`; };
    let webinarAt = ist(2026, 10, 6, 18, 30);
    restoreFetch();
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      if (decodeURIComponent(req.url).includes("'Current Webinar'!A1:Q20")) return json(200, { valueRanges: [{ values: [['Program CODE', 'Program Name', 'Webinar Date and Time', 'Webinar Tag', 'Transition Time'], ['Whatsapp', 'AOE', stamp(webinarAt), 'TAG-1', '']] }] });
      return json(404, {});
    });
    // Too early (23 hours away): nothing is built yet, and the run says when it will be.
    expect(await autoPlan(ctx.app, at(2026, 10, 5, 19, 35))).toMatchObject({ planId: null, skipped: 'The next webinar, 06-10-2026 - 06:30 PM, is 23 hours away; its plan is built within 12 hours of it' });
    // Within 12 hours: built, with the day-old unused automatic plan removed.
    const next = await autoPlan(ctx.app, at(2026, 10, 6, 7, 35));
    expect(next).toMatchObject({ sheetTab: '06-10-2026 - 06:30 PM', skipped: null, removed: 1, note: '06-10-2026 06:30 PM from the Current Webinar sheet' });
    // A plan made by hand for the same webinar (10:30 AM for a sheet 11 AM) means the job leaves it alone.
    webinarAt = ist(2026, 10, 7, 11, 0);
    const hand = await ctx.app.inject({ method: 'POST', url: '/v1/planner/plans', headers: bearer(admin), payload: { targetDate: '2026-10-07', webinarTime: '10:30 AM', total: 1000, testSize: 100, batchSize: 100 } });
    expect(await autoPlan(ctx.app, at(2026, 10, 7, 2, 35))).toMatchObject({ planId: hand.json().id, skipped: 'A plan for 07-10-2026 already exists (07-10-2026 - 10:30 AM)' });
    // A second webinar that day (7 PM) is a different webinar: it gets its own plan once it is near.
    webinarAt = ist(2026, 10, 7, 19, 0);
    const evening = await autoPlan(ctx.app, at(2026, 10, 7, 12, 35));
    expect(evening).toMatchObject({ sheetTab: '07-10-2026 - 07 PM', skipped: null });
    expect(evening.planId).not.toBe(hand.json().id);
    const left = (await ctx.app.inject({ method: 'GET', url: '/v1/planner/plans', headers: bearer(admin) })).json().data.map((p: { id: string }) => p.id).sort();
    // By the 7th the unused automatic plan of the 6th is gone too; the hand-made ones stay.
    expect(left).toEqual([mine.json().id, hand.json().id, evening.planId].sort());
    await ctx.app.inject({ method: 'PUT', url: '/v1/planner/auto', headers: bearer(admin), payload: { enabled: false } });
    expect(await autoPlan(ctx.app, at(2026, 10, 8, 4, 35))).toMatchObject({ planId: null, skipped: 'Automatic plans are switched off' });
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/planner/auto', headers: bearer(agent), payload: { enabled: false } })).statusCode).toBe(403);
  });

  it('still opens a plan saved before the WABA rows had a BM and a rating source, or the data rows their sales fields', async () => {
    const plan = await build();
    await q(ctx.app, `update planner_plans set waba_rows = (select jsonb_agg(r - 'bm' - 'ratingSource') from jsonb_array_elements(waba_rows) r),
      data_rows = (select jsonb_agg(jsonb_set(r, '{stats}', (r->'stats') - 'sent60' - 'sales60' - 'salesPer1000Sent')) from jsonb_array_elements(data_rows) r) where id = $1`, [plan.id]);
    const res = await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().wabaRows[0]).toMatchObject({ bm: null, ratingSource: null });
    expect(res.json().dataRows[0].stats).toMatchObject({ sent60: 0, sales60: 0, salesPer1000Sent: null });
  });

  it('deletes a plan from the page (7 Oct 2026) and leaves the run it made alone', async () => {
    const used = await build();
    const made = await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${used.id}/use`, headers: bearer(admin) });
    expect(made.statusCode, made.body).toBe(201);
    const other = await build();
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/planner/plans/${used.id}`, headers: bearer(agent) })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'DELETE', url: '/v1/planner/plans/01a10000-0000-7000-8000-000000000000', headers: bearer(admin) })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/planner/plans/${used.id}`, headers: bearer(admin) })).statusCode).toBe(204);
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/planner/plans', headers: bearer(admin) })).json();
    expect(list.data.map((p: { id: string }) => p.id)).toEqual([other.id]);
    const run = await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${made.json().runId}`, headers: bearer(admin) });
    expect(run.statusCode, run.body).toBe(200);
  });

  it('keeps the data plan and shows the error when WABA Details cannot be read; agents cannot plan', async () => {
    restoreFetch();
    fakeFetch((req) => (req.url === GOOGLE_TOKEN_URL ? json(200, { access_token: 't', expires_in: 3600 }) : json(403, { error: { message: 'no access' } })));
    const plan = await build();
    expect(plan.status).toBe('ready');
    expect(plan.dataRows.length).toBeGreaterThan(0);
    expect(plan.facts.wabaError).toContain('403');
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/planner/plans', headers: bearer(agent) })).statusCode).toBe(403);
    const bad = await ctx.app.inject({ method: 'POST', url: '/v1/planner/rules', headers: bearer(admin), payload: { kind: 'waba', target: '918116154423', action: 'max', value: 2 } });
    expect(bad.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: 'POST', url: '/v1/planner/rules', headers: bearer(admin), payload: { kind: 'waba', target: '918116154423', action: 'batches', value: 2 } });
    expect(ok.json()).toMatchObject({ target: '+918116154423', action: 'batches', value: 2, until: null });
    const rest = await ctx.app.inject({ method: 'POST', url: '/v1/planner/rules', headers: bearer(admin), payload: { kind: 'waba', target: '918936158261', action: 'never', until: '2027-01-07', note: 'Spam strike' } });
    expect(rest.json()).toMatchObject({ target: '+918936158261', action: 'never', until: '2027-01-07' });
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/planner/rules', headers: bearer(admin), payload: { kind: 'waba', target: '918936158261', action: 'never', until: '7 Jan' } })).statusCode).toBe(400);
  });
});
