import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields } from './contacts-helpers.js';

describe('suppressions', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); });

  it('suppressing a phone marks matching contacts, writes activities, and contact create is refused', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const c = (await admin.post('/v1/contacts', { phone: '98765 43210', email: 'Person@Example.com', name: 'P' })).json();
    const s = await admin.post('/v1/suppressions', { phone: '+91 9876543210', reason: 'STOP received', source: 'inbound' });
    expect(s.statusCode).toBe(201);
    expect(s.json()).toMatchObject({ phone: '+919876543210', phoneLegacy: '919876543210', email: null, reason: 'STOP received', contactId: c.id, contact: { id: c.id, name: 'P' } });
    const after = (await admin.get(`/v1/contacts/${c.id}`)).json();
    expect(after.suppressed).toBe(true);
    expect(after.suppressedAt).toBeTruthy();
    const acts = (await admin.get(`/v1/contacts/${c.id}/activities`)).json();
    expect(acts.data[0]).toMatchObject({ type: 'suppressed', description: 'STOP received' });
    // same identity cannot be created (or re-pointed) while suppressed
    const dupe = await admin.post('/v1/contacts', { phone: '9876543210' });
    expect(dupe.statusCode).toBe(409);
    expect(dupe.json().title).toBe('contact_suppressed');
    const other = (await admin.post('/v1/contacts', { phone: '9876543299' })).json();
    expect((await admin.patch(`/v1/contacts/${other.id}`, { phone: '9876543210' })).json().title).toBe('contact_suppressed');
    // by email too
    expect((await admin.post('/v1/suppressions', { email: 'PERSON@example.com' })).statusCode).toBe(201);
    expect((await admin.post('/v1/contacts', { email: 'person@example.com' })).json().title).toBe('contact_suppressed');
    expect((await admin.post('/v1/suppressions', { phone: '9876543210' })).statusCode).toBe(409);
    expect((await admin.post('/v1/suppressions', { phone: '12' })).statusCode).toBe(400);
  });

  it('check normalises input and lists matches', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    await admin.post('/v1/suppressions', { phone: '9876543210' });
    const yes = (await admin.get('/v1/suppressions/check?phone=09876543210')).json();
    expect(yes).toMatchObject({ suppressed: true, phone: '+919876543210', email: null });
    expect(yes.matches.length).toBe(1);
    expect((await admin.get('/v1/suppressions/check?phone=9876543211')).json().suppressed).toBe(false);
    expect((await admin.get('/v1/suppressions/check?email=nobody@x.com')).json().suppressed).toBe(false);
  });

  it('deleting a suppression clears suppressed_at unless another suppression still covers the contact', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const c = (await admin.post('/v1/contacts', { phone: '9876543210', email: 'a@b.com' })).json();
    const byPhone = (await admin.post('/v1/suppressions', { phone: '9876543210' })).json();
    const byEmail = (await admin.post('/v1/suppressions', { email: 'a@b.com' })).json();
    expect((await admin.delete(`/v1/suppressions/${byPhone.id}`)).statusCode).toBe(200);
    expect((await admin.get(`/v1/contacts/${c.id}`)).json().suppressed).toBe(true);
    expect((await admin.delete(`/v1/suppressions/${byEmail.id}`)).statusCode).toBe(200);
    const restored = (await admin.get(`/v1/contacts/${c.id}`)).json();
    expect(restored.suppressed).toBe(false);
    const acts = (await admin.get(`/v1/contacts/${c.id}/activities?type=unsuppressed`)).json();
    expect(acts.data.length).toBe(1);
    expect((await admin.delete(`/v1/suppressions/${byEmail.id}`)).statusCode).toBe(404);
  });

  it('bulk adds up to 1000 entries synchronously and reports counts', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    await admin.post('/v1/contacts', { phone: '9876543210' });
    await admin.post('/v1/contacts', { phone: '9876543211' });
    await admin.post('/v1/suppressions', { phone: '9876543211' });
    const r = await admin.post('/v1/suppressions/bulk', { reason: 'import', entries: [
      { phone: '9876543210' }, { phone: '9876543211' }, { email: 'x@y.com' }, { phone: 'garbage' }, { phone: '9876543210' },
    ] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ added: 2, alreadySuppressed: 2, invalid: 1, matchedContacts: 1 });
    const list = (await admin.get('/v1/suppressions?limit=2')).json();
    expect(list.data.length).toBe(2);
    expect(list.pageInfo.hasMore).toBe(true);
    const page2 = (await admin.get(`/v1/suppressions?limit=2&cursor=${list.pageInfo.nextCursor}`)).json();
    expect(page2.data.length).toBe(1);
    expect(page2.pageInfo.hasMore).toBe(false);
    expect((await admin.get('/v1/suppressions?q=98765432')).json().data.length).toBe(2);
    expect((await admin.get('/v1/suppressions?q=x@y')).json().data.length).toBe(1);
  });

  it('enforces scopes: read needs contacts:read, write needs suppressions:write', async () => {
    const ro = await t.apiKey(['contacts:read']);
    const rw = await t.apiKey(['suppressions:write']);
    expect((await api(ctx.app, { apiKey: ro }).get('/v1/suppressions')).statusCode).toBe(200);
    expect((await api(ctx.app, { apiKey: ro }).post('/v1/suppressions', { phone: '9876543210' })).statusCode).toBe(403);
    expect((await api(ctx.app, { apiKey: rw }).post('/v1/suppressions', { phone: '9876543210' })).statusCode).toBe(201);
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/suppressions', { phone: '9876543212' })).statusCode).toBe(201);
    expect((await api(ctx.app, null).get('/v1/suppressions')).statusCode).toBe(401);
  });
});
