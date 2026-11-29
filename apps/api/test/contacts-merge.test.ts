import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { seedAdmin, phone } from './messaging-helpers.js';

describe('merging a duplicate contact', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  let survivor: string;
  let duplicate: string;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    H = (await seedAdmin(ctx.app)).headers;
    const a = await ctx.app.inject({ method: 'POST', url: '/v1/contacts', headers: H, payload: { name: 'Rumita Singha', phone: phone(1), email: 'rumita@example.com', lifecycle: 'lead' } });
    const b = await ctx.app.inject({ method: 'POST', url: '/v1/contacts', headers: H, payload: { name: 'Rumita S', phone: phone(2), lifecycle: 'customer' } });
    survivor = a.json().id; duplicate = b.json().id;
  });

  const merge = (into: string, dup: string) =>
    ctx.app.inject({ method: 'POST', url: `/v1/contacts/${into}/merge`, headers: H, payload: { duplicateId: dup } });

  it('moves the payments and history, promotes the lifecycle and keeps the other number', async () => {
    await ctx.pool.query(`insert into payments (id, contact_id, provider, amount, currency, status, paid_at) values (gen_random_uuid(), $1, 'manual', 5999, 'INR', 'captured', now())`, [duplicate]);
    await ctx.pool.query(`insert into contact_campaign_usage (contact_id, kind, batch_label, used_at) values ($1, 'whatsapp_export', '01-09-2026', now())`, [duplicate]);
    const res = await merge(survivor, duplicate);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.moved).toMatchObject({ payments: 1, contact_campaign_usage: 1 });
    expect(body.lifecycleChanged).toBe(true);

    const after = (await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${survivor}`, headers: H })).json();
    expect(after.lifecycle).toBe('customer');
    expect(after.email).toBe('rumita@example.com');
    expect(after.customFields.merged_phone ?? after.attributes?.merged_phone).toBeUndefined();
    // The duplicate is the customer, so its number is now the contact's and the lead's is set aside.
    expect(after.phone).toBe(phone(2));
    const [row] = (await ctx.pool.query(`select attributes->>'merged_phone' as p, wa_export_count from contacts where id = $1`, [survivor])).rows as { p: string; wa_export_count: number }[];
    expect(row!.p).toBe(phone(1));
    expect(row!.wa_export_count).toBe(1);
    const [dup] = (await ctx.pool.query(`select deleted_at, attributes->>'merged_into' as into from contacts where id = $1`, [duplicate])).rows as { deleted_at: Date | null; into: string }[];
    expect(dup!.deleted_at).not.toBeNull();
    expect(dup!.into).toBe(survivor);
  });

  it('lets the survivor take an email it did not have, once the duplicate releases it', async () => {
    const blank = await ctx.app.inject({ method: 'POST', url: '/v1/contacts', headers: H, payload: { name: 'No Email', phone: phone(3) } });
    const withEmail = await ctx.app.inject({ method: 'POST', url: '/v1/contacts', headers: H, payload: { name: 'Has Email', phone: phone(4), email: 'taken@example.com' } });
    const res = await merge(blank.json().id, withEmail.json().id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().filled).toContain('email');
    const after = (await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${blank.json().id}`, headers: H })).json();
    expect(after.email).toBe('taken@example.com');
  });

  it('keeps one row where both sides share a tag, and refuses silly merges', async () => {
    const tag = await ctx.app.inject({ method: 'POST', url: '/v1/tags', headers: H, payload: { name: 'Gold' } });
    for (const id of [survivor, duplicate]) {
      await ctx.app.inject({ method: 'POST', url: `/v1/contacts/${id}/tags`, headers: H, payload: { tags: [tag.json().name] } });
    }
    expect((await merge(survivor, duplicate)).statusCode).toBe(200);
    const [n] = (await ctx.pool.query(`select count(*)::int as n from contact_tags where contact_id = $1`, [survivor])).rows as { n: number }[];
    expect(n!.n).toBe(1);
    expect((await merge(survivor, survivor)).statusCode).toBe(400);
    expect((await merge(survivor, duplicate)).statusCode).toBe(400);
  });

  it('needs an admin or manager', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/contacts/${survivor}/merge`, payload: { duplicateId: duplicate } })).statusCode).toBe(401);
  });
});

describe('a customer is the source of truth', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); H = (await seedAdmin(ctx.app)).headers; });

  const make = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: '/v1/contacts', headers: H, payload });
  const get = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${id}`, headers: H })).json();

  it("keeps the customer's name, number and email even when the lead survives", async () => {
    const lead = await make({ name: 'R S', phone: phone(1), email: 'old@example.com', lifecycle: 'lead' });
    const customer = await make({ name: 'Rumita Singha', phone: phone(2), email: 'paid@example.com', lifecycle: 'customer' });
    const res = await ctx.app.inject({
      method: 'POST', url: `/v1/contacts/${lead.json().id}/merge`, headers: H, payload: { duplicateId: customer.json().id },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().authority).toBe(customer.json().id);

    const after = await get(lead.json().id);
    expect(after.name).toBe('Rumita Singha');
    expect(after.phone).toBe(phone(2));
    expect(after.email).toBe('paid@example.com');
    expect(after.lifecycle).toBe('customer');
    const [row] = (await ctx.pool.query(`select attributes->>'merged_phone' as p, attributes->>'merged_email' as e from contacts where id = $1`, [lead.json().id])).rows as { p: string; e: string }[];
    expect(row).toMatchObject({ p: phone(1), e: 'old@example.com' });
  });

  it("falls back to the lead's value where the customer has none", async () => {
    const lead = await make({ name: 'Has A Name', phone: phone(3), email: 'lead@example.com', lifecycle: 'lead' });
    const customer = await make({ phone: phone(4), lifecycle: 'customer' });
    await ctx.app.inject({ method: 'POST', url: `/v1/contacts/${lead.json().id}/merge`, headers: H, payload: { duplicateId: customer.json().id } });
    const after = await get(lead.json().id);
    expect(after.name).toBe('Has A Name');
    expect(after.email).toBe('lead@example.com');
    expect(after.phone).toBe(phone(4));
  });

  it('leaves two leads alone: the survivor keeps its own details', async () => {
    const a = await make({ name: 'Keeper', phone: phone(5), email: 'keeper@example.com' });
    const b = await make({ name: 'Other', phone: phone(6), email: 'other@example.com' });
    await ctx.app.inject({ method: 'POST', url: `/v1/contacts/${a.json().id}/merge`, headers: H, payload: { duplicateId: b.json().id } });
    const after = await get(a.json().id);
    expect(after.name).toBe('Keeper');
    expect(after.phone).toBe(phone(5));
    expect(after.email).toBe('keeper@example.com');
  });
});
