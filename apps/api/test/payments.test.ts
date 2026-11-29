import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';

const PHONE = '98765 43210';
const E164 = '+919876543210';

describe('payments', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin }); });

  const pay = (body: Record<string, unknown>) => admin.post('/v1/payments', body);
  const events = async (type: string) => (await ctx.pool.query(`select payload from domain_events where type = $1 order by id`, [type])).rows as { payload: Record<string, unknown> }[];
  const timeline = async (contactId: string) =>
    (await ctx.pool.query(`select type, title, data, occurred_at from activities where contact_id = $1 and type = 'payment' order by occurred_at desc`, [contactId])).rows as { title: string; data: Record<string, unknown>; occurred_at: Date }[];

  it('creates the payer as a customer when nobody matches', async () => {
    const r = await pay({ phone: PHONE, email: 'Ravi@Example.COM', name: 'Ravi Kumar', provider: 'razorpay', externalId: 'pay_A1', amount: 4999, product: 'Masterclass', tags: ['Paid'], customFields: { city: 'Delhi' } });
    expect(r.statusCode, r.body).toBe(201);
    const b = r.json();
    expect(b.contactCreated).toBe(true);
    expect(b.paymentCreated).toBe(true);
    expect(b.contact).toMatchObject({ lifecycle: 'customer', name: 'Ravi Kumar', phone: E164, email: 'ravi@example.com' });
    expect(b.contact.customFields.city).toBe('Delhi');
    expect(b.contact.tags.map((x: { name: string }) => x.name)).toEqual(['Paid']);
    expect(b.payment).toMatchObject({ provider: 'razorpay', externalId: 'pay_A1', amount: '4999.00', currency: 'INR', status: 'captured', product: 'Masterclass', contactId: b.contact.id });

    const trail = await timeline(b.contact.id);
    expect(trail.length).toBe(1);
    expect(trail[0]!.title).toBe('Payment captured: INR 4999.00 — Masterclass');
    expect(trail[0]!.data).toMatchObject({ paymentId: b.payment.id, amount: '4999.00', status: 'captured', provider: 'razorpay' });
    const recorded = await events('payment.recorded');
    expect(recorded.length).toBe(1);
    expect((recorded[0]!.payload as { payment: { id: string } }).payment.id).toBe(b.payment.id);
  });

  it('matches an existing contact by phone and by email, filling only what is missing', async () => {
    const byPhone = (await admin.post('/v1/contacts', { phone: PHONE, lifecycle: 'lead' })).json();
    const r1 = await pay({ phone: '+91 98765 43210', email: 'ravi@example.com', name: 'Ravi', amount: '1000.00', provider: 'tagmango', externalId: 'tm_1' });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().contactCreated).toBe(false);
    expect(r1.json().contact.id).toBe(byPhone.id);
    expect(r1.json().contact).toMatchObject({ name: 'Ravi', email: 'ravi@example.com', lifecycle: 'customer' });

    const byEmail = (await admin.post('/v1/contacts', { email: 'meera@example.com', name: 'Meera', lifecycle: 'lead' })).json();
    const r2 = await pay({ email: 'Meera@Example.com', name: 'Should not overwrite', amount: 2500, provider: 'manual' });
    expect(r2.json().contactCreated).toBe(false);
    expect(r2.json().contact.id).toBe(byEmail.id);
    expect(r2.json().contact.name).toBe('Meera');
    expect(r2.json().contact.lifecycle).toBe('customer');
    // no phone was sent, so the contact still has none
    expect(r2.json().contact.phone).toBeNull();
  });

  it('promotes the lifecycle to customer exactly once and emits contact.lifecycle_changed', async () => {
    const c = (await admin.post('/v1/contacts', { phone: PHONE, lifecycle: 'lead' })).json();
    const first = await pay({ phone: PHONE, amount: 100, provider: 'manual' });
    expect(first.json().lifecycleChanged).toBe(true);
    expect(first.json().contact.lifecycle).toBe('customer');
    const second = await pay({ phone: PHONE, amount: 200, provider: 'manual' });
    expect(second.json().lifecycleChanged).toBe(false);

    const changed = await events('contact.lifecycle_changed');
    expect(changed.length).toBe(1);
    expect(changed[0]!.payload).toMatchObject({ id: c.id, before: 'lead', after: 'customer' });
    const acts = (await ctx.pool.query(`select title from activities where contact_id = $1 and type = 'lifecycle_changed'`, [c.id])).rows;
    expect(acts.length).toBe(1);
  });

  it('re-posting the same provider payment id updates that row and never duplicates', async () => {
    const a = await pay({ phone: PHONE, provider: 'razorpay', externalId: 'pay_DUP', amount: '4999.00', status: 'captured' });
    expect(a.statusCode).toBe(201);
    const b = await pay({ phone: PHONE, provider: 'razorpay', externalId: 'pay_DUP', amount: '4999.00', status: 'refunded' });
    expect(b.statusCode).toBe(200);
    expect(b.json().paymentCreated).toBe(false);
    expect(b.json().payment.id).toBe(a.json().payment.id);
    expect(b.json().payment.status).toBe('refunded');
    // an exact replay changes nothing and still does not append
    const c = await pay({ phone: PHONE, provider: 'razorpay', externalId: 'pay_DUP', amount: '4999.00', status: 'refunded' });
    expect(c.json().payment.id).toBe(a.json().payment.id);

    const { rows } = await ctx.pool.query(`select count(*)::int as n from payments`);
    expect(rows[0]!.n).toBe(1);
    // same external id under a different provider is a different payment
    await pay({ phone: PHONE, provider: 'tagmango', externalId: 'pay_DUP', amount: '10.00' });
    expect((await ctx.pool.query(`select count(*)::int as n from payments`)).rows[0]!.n).toBe(2);
    // the trail records the create and the status change, not the no-op replay
    const trail = await timeline(a.json().contact.id);
    expect(trail.map((x) => x.title)).toEqual(expect.arrayContaining(['Payment captured: INR 4999.00', 'Payment captured → refunded: INR 4999.00']));
    expect(trail.filter((x) => x.title.includes('4999')).length).toBe(2);
  });

  it('keeps every payment as a trail in date order with a lifetime value', async () => {
    const days = ['2026-01-10T10:00:00.000Z', '2026-03-05T10:00:00.000Z', '2026-07-21T10:00:00.000Z'];
    for (const [i, paidAt] of days.entries()) {
      const r = await pay({ phone: PHONE, amount: (i + 1) * 1000, provider: 'manual', externalId: `m_${i}`, paidAt, product: `Course ${i}` });
      expect(r.statusCode).toBe(201);
    }
    await pay({ phone: PHONE, amount: 500, provider: 'manual', externalId: 'm_refund', paidAt: '2026-08-01T10:00:00.000Z', status: 'refunded' });
    const contactId = (await admin.get(`/v1/contacts/lookup?phone=${encodeURIComponent(PHONE)}`)).json().id;

    const list = await admin.get(`/v1/contacts/${contactId}/payments`);
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.data.map((p: { externalId: string }) => p.externalId)).toEqual(['m_refund', 'm_2', 'm_1', 'm_0']);
    expect(body.totals).toMatchObject({ lifetimeValue: '6000.00', currency: 'INR', count: 4, capturedCount: 3 });

    const trail = await timeline(contactId);
    expect(trail.length).toBe(4);
    expect(trail.map((x) => x.occurred_at.toISOString())).toEqual(['2026-08-01T10:00:00.000Z', ...[...days].reverse()]);
  });

  it('records a payment for a suppressed person without un-suppressing them', async () => {
    await admin.post('/v1/suppressions', { phone: PHONE, reason: 'asked to stop' });
    const r = await pay({ phone: PHONE, amount: 999, provider: 'manual' });
    expect(r.statusCode).toBe(201);
    expect(r.json().contact.suppressed).toBe(true);
    expect(r.json().contact.lifecycle).toBe('customer');
    // and again once the contact exists
    const again = await pay({ phone: PHONE, amount: 111, provider: 'manual' });
    expect(again.statusCode).toBe(201);
    expect(again.json().contact.suppressed).toBe(true);
    expect((await ctx.pool.query(`select count(*)::int as n from payments`)).rows[0]!.n).toBe(2);
  });

  it('lists and filters, reads one, and patches status / description / metadata only', async () => {
    const a = (await pay({ phone: PHONE, provider: 'razorpay', externalId: 'r1', amount: 100, paidAt: '2026-02-01T00:00:00.000Z' })).json();
    const b = (await pay({ email: 'other@example.com', provider: 'tagmango', externalId: 't1', amount: 200, paidAt: '2026-04-01T00:00:00.000Z', status: 'pending' })).json();

    expect((await admin.get('/v1/payments')).json().data.length).toBe(2);
    expect((await admin.get('/v1/payments?provider=tagmango')).json().data.map((p: { id: string }) => p.id)).toEqual([b.payment.id]);
    expect((await admin.get('/v1/payments?status=pending')).json().data.length).toBe(1);
    expect((await admin.get(`/v1/payments?contactId=${a.contact.id}`)).json().data.length).toBe(1);
    expect((await admin.get('/v1/payments?from=2026-03-01T00:00:00.000Z')).json().data.map((p: { id: string }) => p.id)).toEqual([b.payment.id]);
    expect((await admin.get('/v1/payments?to=2026-03-01T00:00:00.000Z')).json().data.map((p: { id: string }) => p.id)).toEqual([a.payment.id]);

    const page1 = (await admin.get('/v1/payments?limit=1')).json();
    expect(page1.pageInfo.hasMore).toBe(true);
    const page2 = (await admin.get(`/v1/payments?limit=1&cursor=${encodeURIComponent(page1.pageInfo.nextCursor)}`)).json();
    expect(page2.data[0].id).toBe(a.payment.id);

    expect((await admin.get(`/v1/payments/${a.payment.id}`)).json().amount).toBe('100.00');
    const patched = await admin.patch(`/v1/payments/${b.payment.id}`, { status: 'captured', description: 'settled', metadata: { utr: 'X1' } });
    expect(patched.json()).toMatchObject({ status: 'captured', description: 'settled', metadata: { utr: 'X1' }, amount: '200.00' });
    expect((await admin.patch(`/v1/payments/${b.payment.id}`, { amount: '1.00' })).statusCode).toBe(400);
    expect((await admin.get(`/v1/payments/${'00000000-0000-7000-8000-000000000000'}`)).statusCode).toBe(404);
  });

  it('enforces roles, scopes and input validation', async () => {
    expect((await api(ctx.app, null).post('/v1/payments', { phone: PHONE, amount: 1 })).statusCode).toBe(401);
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/payments', { phone: PHONE, amount: 1 })).statusCode).toBe(403);
    expect((await api(ctx.app, { bearer: t.manager }).post('/v1/payments', { phone: PHONE, amount: 1 })).statusCode).toBe(201);
    expect((await api(ctx.app, { bearer: t.agent }).get('/v1/payments')).statusCode).toBe(200);

    const readKey = await t.apiKey(['payments:read']);
    expect((await api(ctx.app, { apiKey: readKey }).get('/v1/payments')).statusCode).toBe(200);
    expect((await api(ctx.app, { apiKey: readKey }).post('/v1/payments', { phone: PHONE, amount: 1 })).statusCode).toBe(403);
    const writeKey = await t.apiKey(['payments:write']);
    expect((await api(ctx.app, { apiKey: writeKey }).post('/v1/payments', { phone: '9000000001', amount: 1 })).statusCode).toBe(201);

    expect((await pay({ amount: 100 })).statusCode).toBe(400);
    expect((await pay({ phone: 'not-a-phone', amount: 100 })).statusCode).toBe(400);
    expect((await pay({ phone: PHONE, amount: 'lots' })).statusCode).toBe(400);
    expect((await pay({ phone: PHONE, amount: 100, status: 'weird' })).statusCode).toBe(400);
    expect((await admin.get('/v1/contacts/00000000-0000-7000-8000-000000000000/payments')).statusCode).toBe(404);
  });
});
