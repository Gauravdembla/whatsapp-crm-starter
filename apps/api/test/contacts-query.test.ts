import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { contacts } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';
import { newId } from '../src/lib/ids.js';
import { pageQuery, alive } from '../src/modules/contacts/listing.js';

interface SeedRow { name: string; email: string | null; phone: string; lifecycle?: 'lead' | 'customer' | 'webinar_lead'; leadSource?: string; attributes?: Record<string, unknown>; createdAt: Date }

/** Direct multi-row insert (no activities/audit) for pagination and planner tests. */
async function insertContacts(app: FastifyInstance, rows: SeedRow[]) {
  const values = rows.map(r => ({
    id: newId(), lifecycle: r.lifecycle ?? 'lead', name: r.name, email: r.email, phoneE164: `+91${r.phone}`, phoneNational: r.phone, phoneCountry: 'IN',
    leadSource: r.leadSource ?? null, attributes: r.attributes ?? {}, createdAt: r.createdAt,
  }));
  for (let i = 0; i < values.length; i += 2000) await app.db.insert(contacts).values(values.slice(i, i + 2000));
}

const planText = (plan: unknown): string => JSON.stringify(plan);

describe('contacts: list / search / query', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin });
    const base = Date.UTC(2026, 0, 1);
    const rows: SeedRow[] = Array.from({ length: 25 }, (_, i) => ({
      name: i % 5 === 0 ? `Ravi ${i}` : `Person ${String(i).padStart(2, '0')}`, email: i % 7 === 0 ? null : `user${i}@example.com`,
      phone: `98765${String(43200 + i)}`, lifecycle: i < 5 ? 'customer' : 'lead', leadSource: i % 2 ? 'facebook' : 'google',
      attributes: i % 3 === 0 ? { webinar_tag: `21Sep-${i}`, score: i } : {}, createdAt: new Date(base + i * 60_000),
    }));
    await insertContacts(ctx.app, rows);
  });

  it('paginates by keyset on (created_at desc, id desc) without gaps or duplicates', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r = await admin.get(`/v1/contacts?limit=10${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.statusCode).toBe(200);
      const body = r.json();
      seen.push(...body.data.map((c: { id: string }) => c.id));
      const dates = body.data.map((c: { createdAt: string }) => c.createdAt);
      expect([...dates].sort().reverse()).toEqual(dates);
      cursor = body.pageInfo.nextCursor; pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(25);
    expect((await admin.get('/v1/contacts?cursor=garbage')).statusCode).toBe(400);
    const asc = (await admin.get('/v1/contacts?sort=created_at&limit=3')).json();
    expect(asc.data.map((c: { name: string }) => c.name)).toEqual(['Ravi 0', 'Person 01', 'Person 02']);
    const byName = (await admin.get('/v1/contacts?sort=name&limit=2')).json();
    expect(byName.data.map((c: { name: string }) => c.name)).toEqual(['Person 01', 'Person 02']);
    const byName2 = (await admin.get(`/v1/contacts?sort=name&limit=2&cursor=${byName.pageInfo.nextCursor}`)).json();
    expect(byName2.data.map((c: { name: string }) => c.name)).toEqual(['Person 03', 'Person 04']);
    expect((await admin.get(`/v1/contacts?sort=-name&cursor=${byName.pageInfo.nextCursor}`)).statusCode).toBe(400);
  });

  it('count modes: exact, estimate (exact when small), none; contact_counts table used when unfiltered', async () => {
    expect((await admin.get('/v1/contacts?count=exact&limit=1')).json().pageInfo).toMatchObject({ count: 25, countIsExact: true, hasMore: true });
    expect((await admin.get('/v1/contacts?count=none&limit=1')).json().pageInfo).toMatchObject({ count: null, countIsExact: false });
    expect((await admin.get('/v1/contacts?count=estimate&lifecycle=customer')).json().pageInfo).toMatchObject({ count: 5, countIsExact: true });
    await ctx.pool.query(`insert into contact_counts (lifecycle, count) values ('lead', 1900000), ('customer', 2500)`);
    expect((await admin.get('/v1/contacts?lifecycle=lead')).json().pageInfo).toMatchObject({ count: 1900000, countIsExact: false });
    expect((await admin.get('/v1/contacts')).json().pageInfo).toMatchObject({ count: 1902500, countIsExact: false });
    expect((await admin.get('/v1/contacts?lifecycle=lead&q=ravi')).json().pageInfo.countIsExact).toBe(true);
  });

  it('filters by lifecycle and tag; q searches by phone prefix, E.164, email prefix, name prefix, trigram', async () => {
    const customer = (await admin.get('/v1/contacts?lifecycle=customer')).json();
    expect(customer.data.length).toBe(5);
    const target = customer.data[0];
    await admin.post(`/v1/contacts/${target.id}/tags`, { tags: ['Gold'] });
    expect((await admin.get('/v1/contacts?tag=gold')).json().data.map((c: { id: string }) => c.id)).toEqual([target.id]);
    const names = async (q: string) => ((await admin.get(`/v1/contacts?q=${encodeURIComponent(q)}&limit=100`)).json().data as { name: string }[]).map(c => c.name);
    expect((await names('9876543201')).length).toBe(1);
    expect((await names('+91 98765 43201')).length).toBe(1);
    expect((await names('987654320')).length).toBe(10);
    expect((await names('user1@')).length).toBe(1);
    expect((await names('user2@example')).length).toBe(1);
    expect((await names('ra')).every(n => n.startsWith('Ravi'))).toBe(true);
    expect((await names('ra')).length).toBe(5);
    expect((await names('avi 1')).sort()).toEqual(['Ravi 10', 'Ravi 15']);
    expect((await names('example.com')).length).toBe(21);
  });

  it('POST /contacts/query compiles the DSL (and/or, cf.* columns and jsonb, tags) with fields projection', async () => {
    const gold = (await admin.get('/v1/contacts?lifecycle=customer&limit=2')).json().data;
    for (const c of gold) await admin.post(`/v1/contacts/${c.id}/tags`, { tags: ['Gold'] });
    expect((await admin.post('/v1/custom-fields', { label: 'Score', type: 'number' })).statusCode).toBe(201);
    const q = (body: unknown) => admin.post('/v1/contacts/query', body);
    const r1 = (await q({ where: { and: [{ field: 'lifecycle', op: 'eq', value: 'customer' }, { field: 'cf.lead_source', op: 'eq', value: 'facebook' }] }, count: 'exact' })).json();
    expect(r1.pageInfo).toMatchObject({ count: 2, countIsExact: true });
    expect(r1.data.every((c: { lifecycle: string; customFields: { lead_source: string } }) => c.lifecycle === 'customer' && c.customFields.lead_source === 'facebook')).toBe(true);
    const r2 = (await q({ where: { or: [{ field: 'cf.webinar_tag', op: 'starts_with', value: '21Sep-1' }, { field: 'tags', op: 'has_any', value: ['gold'] }] }, count: 'exact', sort: 'name' })).json();
    expect(r2.pageInfo.count).toBe(5);
    const r3 = (await q({ where: { field: 'cf.score', op: 'exists' }, fields: ['id', 'name', 'cf.webinar_tag'], limit: 2 })).json();
    expect(Object.keys(r3.data[0]).sort()).toEqual(['customFields', 'id', 'name']);
    expect(Object.keys(r3.data[0].customFields)).toEqual(['webinar_tag']);
    expect(r3.pageInfo.hasMore).toBe(true);
    const r3b = (await q({ where: { field: 'cf.score', op: 'exists' }, fields: ['id'], limit: 2, cursor: r3.pageInfo.nextCursor })).json();
    expect(r3b.data[0].id).not.toBe(r3.data[0].id);
    const r4 = (await q({ where: { and: [{ field: 'tags', op: 'is_empty' }, { field: 'email', op: 'not_exists' }] }, count: 'exact' })).json();
    expect(r4.pageInfo.count).toBe(4);
    const r5 = (await q({ where: { field: 'phone', op: 'in', value: ['9876543200', '+919876543201', 'bad'] }, count: 'exact' })).json();
    expect(r5.pageInfo.count).toBe(2);
    expect((await q({ where: { field: 'nope', op: 'eq', value: 1 } })).statusCode).toBe(400);
    expect((await q({ where: { field: 'id', op: 'eq', value: 'x' } })).statusCode).toBe(400);
    expect((await q({ where: { and: [] } })).statusCode).toBe(400);
    expect((await q({})).json().pageInfo.countIsExact).toBe(true);
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/contacts/query', { where: { field: 'cf.tag_mango_access_token', op: 'exists' } })).statusCode).toBe(200);
  });

  it('filters on engagement so a past batch can be retargeted by who read or replied', async () => {
    const all = (await admin.get('/v1/contacts?lifecycle=lead&limit=6')).json().data as { id: string }[];
    const [readIt, repliedIt, deliveredOnly, failedTwice, untouched] = all;
    // Stand in for what the Meta webhook writes: one batch exported on Wednesday, four different outcomes.
    await ctx.app.db.execute(sql`update contacts set last_wa_export_at = now() - interval '4 days', wa_batch_label = 'Wed-Batch',
      wa_export_count = 1 where id in (${readIt!.id}, ${repliedIt!.id}, ${deliveredOnly!.id}, ${failedTwice!.id})`);
    await ctx.app.db.execute(sql`insert into contact_message_stats (contact_id, sent, delivered, read, failed, last_delivered_at, last_read_at, last_failed_at, last_inbound_at) values
      (${readIt!.id},       1, 1, 1, 0, now() - interval '4 days', now() - interval '4 days', null, null),
      (${repliedIt!.id},    1, 1, 1, 0, now() - interval '4 days', now() - interval '4 days', null, now() - interval '3 days'),
      (${deliveredOnly!.id},1, 1, 0, 0, now() - interval '4 days', null, null, null),
      (${failedTwice!.id},  2, 0, 0, 2, null, null, now() - interval '4 days', null)`);

    const q = (body: unknown) => admin.post('/v1/contacts/query', body);
    const inBatch = { field: 'wa_batch_label', op: 'eq', value: 'Wed-Batch' };

    const engaged = (await q({ where: { and: [inBatch, { or: [{ field: 'wa_read', op: 'gt', value: 0 }, { field: 'replied', op: 'eq', value: true }] }] }, count: 'exact' })).json();
    expect(engaged.pageInfo.count).toBe(2);
    expect(engaged.data.map((c: { id: string }) => c.id).sort()).toEqual([readIt!.id, repliedIt!.id].sort());

    const repliedOnly = (await q({ where: { field: 'replied', op: 'eq', value: true }, count: 'exact' })).json();
    expect(repliedOnly.pageInfo.count).toBe(1);

    const silent = (await q({ where: { and: [inBatch, { field: 'wa_read', op: 'eq', value: 0 }] }, count: 'exact' })).json();
    expect(silent.pageInfo.count).toBe(2);

    // A contact with no stats row counts as zero rather than dropping out of a count comparison.
    const neverMessaged = (await q({ where: { and: [{ field: 'wa_exported', op: 'eq', value: false }, { field: 'wa_sent', op: 'eq', value: 0 }] }, count: 'exact' })).json();
    expect(neverMessaged.pageInfo.count).toBeGreaterThan(0);
    expect(neverMessaged.data.some((c: { id: string }) => c.id === untouched!.id)).toBe(true);

    const hardFailing = (await q({ where: { field: 'wa_failed', op: 'gte', value: 2 }, count: 'exact' })).json();
    expect(hardFailing.pageInfo.count).toBe(1);
    expect(hardFailing.data[0].id).toBe(failedTwice!.id);

    const readRecently = (await q({ where: { field: 'last_read_at', op: 'gte', value: new Date(Date.now() - 7 * 864e5).toISOString() }, count: 'exact' })).json();
    expect(readRecently.pageInfo.count).toBe(2);
  });

  it('the lifecycle list is served by contacts_list_ix (EXPLAIN)', async () => {
    const base = Date.UTC(2025, 0, 1);
    await insertContacts(ctx.app, Array.from({ length: 4000 }, (_, i) => ({ name: `Bulk ${i}`, email: `bulk${i}@example.com`, phone: `9${String(100000000 + i)}`, createdAt: new Date(base + i * 1000) })));
    await ctx.pool.query('analyze contacts');
    const q = pageQuery(ctx.app.db, { where: sql`${contacts.lifecycle} = 'lead'`, sort: '-created_at', limit: 50, count: 'none' });
    const r = await ctx.app.db.execute(sql`explain (format json) ${q}`);
    const plan = planText(r.rows[0]);
    expect(plan).toContain('contacts_list_ix');
    expect(plan).not.toContain('"Sort"');
    const first = (await admin.get('/v1/contacts?limit=1')).json();
    const c2 = pageQuery(ctx.app.db, { where: sql`${contacts.lifecycle} = 'lead'`, sort: '-created_at', limit: 50, count: 'none', cursor: first.pageInfo.nextCursor });
    expect(planText((await ctx.app.db.execute(sql`explain (format json) ${c2}`)).rows[0])).toContain('contacts_list_ix');
    void alive;
  });
});

describe('contacts: campaign usage', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin }); });

  it('mark records usage, bumps denormalised columns, reports not-found; reset recomputes; fresh-count reflects it', async () => {
    const a = (await admin.post('/v1/contacts', { phone: '9876543210' })).json();
    const b = (await admin.post('/v1/contacts', { phone: '9876543211' })).json();
    await admin.post('/v1/contacts', { phone: '9876543212', email: 'c@x.com' });
    await admin.post('/v1/contacts', { email: 'nophone@x.com' });
    expect((await admin.get('/v1/contacts/fresh-count')).json()).toEqual({ count: 3, countIsExact: true });

    const m1 = await admin.post('/v1/contacts/campaign-usage/mark', { phones: ['919876543210', '+91 9876543211', '9876543299', 'junk'], batchLabel: '21-Sep-2026 Batch-1' });
    expect(m1.statusCode).toBe(200);
    expect(m1.json()).toEqual({ updated: 2, notFound: ['junk', '9876543299'], notFoundCount: 2 });
    const aAfter = (await admin.get(`/v1/contacts/${a.id}`)).json();
    expect(aAfter.campaignUsage).toMatchObject({ count: 1, batchLabel: '21-Sep-2026 Batch-1' });
    expect(aAfter.campaignUsage.lastAt).toBeTruthy();
    expect((await admin.get('/v1/contacts/fresh-count')).json().count).toBe(1);

    await new Promise(r => setTimeout(r, 5));
    const m2 = await admin.post('/v1/contacts/campaign-usage/mark', { phones: ['9876543210'], batchLabel: '22-Sep-2026 Batch-1', kind: 'campaign_send' });
    expect(m2.json().updated).toBe(1);
    const usage = (await admin.get(`/v1/contacts/${a.id}/campaign-usage`)).json();
    expect(usage.summary).toMatchObject({ count: 2, batchLabel: '22-Sep-2026 Batch-1' });
    expect(usage.rows.map((r: { batchLabel: string; kind: string }) => [r.batchLabel, r.kind])).toEqual([['22-Sep-2026 Batch-1', 'campaign_send'], ['21-Sep-2026 Batch-1', 'whatsapp_export']]);
    const acts = (await admin.get(`/v1/contacts/${a.id}/activities?type=exported_to_campaign`)).json();
    expect(acts.data.length).toBe(2);

    const reset = await admin.post('/v1/contacts/campaign-usage/reset', { batchLabel: '21-Sep-2026 Batch-1' });
    expect(reset.json()).toEqual({ deleted: 2, contactsUpdated: 2 });
    expect((await admin.get(`/v1/contacts/${a.id}`)).json().campaignUsage).toMatchObject({ count: 1, batchLabel: '22-Sep-2026 Batch-1' });
    expect((await admin.get(`/v1/contacts/${b.id}`)).json().campaignUsage).toEqual({ count: 0, lastAt: null, batchLabel: null });
    expect((await admin.get('/v1/contacts/fresh-count')).json().count).toBe(2);
    expect((await admin.post('/v1/contacts/campaign-usage/reset', { batchLabel: 'nothing' })).json()).toEqual({ deleted: 0, contactsUpdated: 0 });

    const ro = api(ctx.app, { apiKey: await t.apiKey(['contacts:read']) });
    expect((await ro.post('/v1/contacts/campaign-usage/mark', { phones: ['9876543210'], batchLabel: 'x' })).statusCode).toBe(403);
    expect((await ro.get('/v1/contacts/fresh-count')).statusCode).toBe(200);
  });
});

describe('filtering contacts by money', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: Api;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    const t = await seedAuth(ctx.app);
    admin = api(ctx.app, { bearer: t.admin });
    const mk = async (name: string, phone: string) => (await admin.post('/v1/contacts', { name, phone })).json().id as string;
    const rich = await mk('Big Spender', '+919312812083');
    const small = await mk('Small Spender', '+919555530187');
    await mk('Never Paid', '+919334256040');
    await ctx.pool.query(`insert into payments (id, contact_id, provider, amount, currency, status, product, paid_at)
      values (gen_random_uuid(), $1, 'razorpay', 5999, 'INR', 'captured', 'Diamond Program', now()),
             (gen_random_uuid(), $1, 'gpay', 40000, 'INR', 'captured', 'Inner Circle', now() - interval '40 days'),
             (gen_random_uuid(), $2, 'instamojo', 999, 'INR', 'captured', 'Daily Angel Practice', now())`, [rich, small]);
  });

  const names = async (where: unknown) => {
    const res = await admin.post('/v1/contacts/query', { where, fields: ['id', 'name'] });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json().data as { name: string }[]).map((c) => c.name).sort();
  };

  it('compares the lifetime total, counting a contact who never paid as zero', async () => {
    expect(await names({ field: 'payment_total', op: 'gte', value: 10000 })).toEqual(['Big Spender']);
    expect(await names({ field: 'payment_total', op: 'lt', value: 1000 })).toEqual(['Never Paid', 'Small Spender'].sort());
    expect(await names({ field: 'payment_total', op: 'between', value: [900, 6000] })).toEqual(['Small Spender']);
  });

  it('counts payments and finds the last one', async () => {
    expect(await names({ field: 'payment_count', op: 'gt', value: 1 })).toEqual(['Big Spender']);
    expect(await names({ field: 'last_payment_at', op: 'lt', value: new Date(Date.now() - 86400000).toISOString() })).toEqual([]);
  });

  it('matches on what they bought and how they paid', async () => {
    expect(await names({ field: 'payment_product', op: 'contains', value: 'circle' })).toEqual(['Big Spender']);
    expect(await names({ field: 'payment_provider', op: 'eq', value: 'instamojo' })).toEqual(['Small Spender']);
    expect(await names({ field: 'payment_product', op: 'is_not_empty' })).toEqual(['Big Spender', 'Small Spender'].sort());
  });
});
