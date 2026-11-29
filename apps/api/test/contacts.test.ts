import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';

describe('contacts: create / get / lookup', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin }); });

  it('normalises identity, routes custom fields to columns/jsonb, auto-creates tags', async () => {
    const r = await admin.post('/v1/contacts', {
      name: 'Ravi Kumar', phone: '98765 43210', email: 'Ravi@Example.COM', whatsapp: '+91 9876543210',
      customFields: { 'Lead Source': 'facebook', city: 'Delhi', webinar_tag: '21Sep', 'Tag Mango Access Token': 'tok_secret', lead_creation_month: 'Sep-2026' },
      tags: ['VIP', 'vip', 'Webinar Sep'],
    });
    expect(r.statusCode).toBe(201);
    const c = r.json();
    expect(c).toMatchObject({
      lifecycle: 'lead', name: 'Ravi Kumar', email: 'ravi@example.com', phone: '+919876543210', phoneLegacy: '919876543210', phoneNational: '9876543210',
      phoneCountry: 'IN', phoneIsMobile: true, whatsapp: '+919876543210', suppressed: false, waExportCount: 0,
      campaignUsage: { count: 0, lastAt: null, batchLabel: null }, messageStats: null,
      customFields: { lead_source: 'facebook', city: 'Delhi', webinar_tag: '21Sep', tag_mango_access_token: 'tok_secret', lead_creation_month: 'Sep-2026' },
    });
    expect(c.tags.map((x: { name: string }) => x.name).sort()).toEqual(['VIP', 'Webinar Sep']);
    const { rows } = await ctx.pool.query(`select lead_source, city, whatsapp_e164, attributes, email_raw from contacts where id = $1`, [c.id]);
    expect(rows[0]).toMatchObject({ lead_source: 'facebook', city: 'Delhi', whatsapp_e164: null, email_raw: 'Ravi@Example.COM', attributes: { webinar_tag: '21Sep', tag_mango_access_token: 'tok_secret', lead_creation_month: 'Sep-2026' } });
    // whatsapp stored only when different from phone
    const d = (await admin.post('/v1/contacts', { phone: '9876543211', whatsapp: '9876543299' })).json();
    expect(d.whatsapp).toBe('+919876543299');
    expect(d.whatsappLegacy).toBe('919876543299');
    // sensitive values are masked for non-admins
    const asAgent = (await api(ctx.app, { bearer: t.agent }).get(`/v1/contacts/${c.id}`)).json();
    expect(asAgent.customFields.tag_mango_access_token).toBe('••••••');
    expect(asAgent.customFields.webinar_tag).toBe('21Sep');
    const asAdmin = (await admin.get(`/v1/contacts/${c.id}`)).json();
    expect(asAdmin.customFields.tag_mango_access_token).toBe('tok_secret');
  });

  it('validates: invalid phone, missing identity, unknown custom field, bad typed values', async () => {
    expect((await admin.post('/v1/contacts', { phone: '123' })).json()).toMatchObject({ status: 400, detail: expect.stringMatching(/Invalid phone/) });
    expect((await admin.post('/v1/contacts', { name: 'nobody' })).statusCode).toBe(400);
    expect((await admin.post('/v1/contacts', { phone: '9876543210', email: 'not-an-email' })).statusCode).toBe(400);
    const unknown = await admin.post('/v1/contacts', { phone: '9876543210', customFields: { nope: 1 } });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().detail).toMatch(/Unknown custom field "nope"/);
    await admin.post('/v1/custom-fields', { label: 'Score', type: 'number' });
    const badNum = await admin.post('/v1/contacts', { phone: '9876543210', customFields: { score: 'abc' } });
    expect(badNum.statusCode).toBe(400);
    expect(badNum.json().detail).toMatch(/expected a number/);
    const ok = (await admin.post('/v1/contacts', { phone: '9876543210', customFields: { score: '42' } })).json();
    expect(ok.customFields.score).toBe(42);
  });

  it('createUnknownFields=true auto-creates jsonb definitions', async () => {
    const r = await admin.post('/v1/contacts?createUnknownFields=true', { phone: '9876543210', customFields: { 'Fav Colour': 'blue', 'Fav Colour ': 'green' } });
    expect(r.statusCode).toBe(201);
    expect(r.json().customFields.fav_colour).toBe('green');
    const defs = (await admin.get('/v1/custom-fields')).json() as { key: string; storage: string }[];
    expect(defs.find(d => d.key === 'fav_colour')).toMatchObject({ storage: 'jsonb' });
    expect(defs.length).toBe(36);
  });

  it('409 contact_exists with existingId on phone/email conflict; upsert=true merges instead', async () => {
    const first = (await admin.post('/v1/contacts', { phone: '9876543210', email: 'a@b.com', name: 'A', customFields: { city: 'Delhi' } })).json();
    const dupe = await admin.post('/v1/contacts', { phone: '+919876543210', email: 'other@b.com' });
    expect(dupe.statusCode).toBe(409);
    expect(dupe.json()).toMatchObject({ title: 'contact_exists', details: { existingId: first.id, by: 'phone' } });
    const byEmail = await admin.post('/v1/contacts', { phone: '9876543299', email: 'A@B.com' });
    expect(byEmail.json().details).toMatchObject({ existingId: first.id, by: 'email' });
    const up = await admin.post('/v1/contacts?upsert=true', { phone: '9876543210', name: 'A2', lifecycle: 'customer', customFields: { city: 'Mumbai', webinar_tag: 'x' }, tags: ['Gold'] });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ id: first.id, name: 'A2', lifecycle: 'customer', email: 'a@b.com', customFields: { city: 'Mumbai', webinar_tag: 'x' } });
    expect(up.json().tags.map((x: { name: string }) => x.name)).toEqual(['Gold']);
    // upsert without lifecycle does not downgrade
    expect((await admin.post('/v1/contacts?upsert=true', { phone: '9876543210', name: 'A3' })).json().lifecycle).toBe('customer');
  });

  it('lookup normalises phone/email; 404 when absent', async () => {
    const c = (await admin.post('/v1/contacts', { phone: '9876543210', email: 'Look@Up.com' })).json();
    expect((await admin.get('/v1/contacts/lookup?phone=0%209876543210')).json().id).toBe(c.id);
    expect((await admin.get('/v1/contacts/lookup?email=LOOK@up.com')).json().id).toBe(c.id);
    expect((await admin.get('/v1/contacts/lookup?phone=9876543299')).statusCode).toBe(404);
    expect((await admin.get('/v1/contacts/lookup?phone=abc')).statusCode).toBe(400);
  });

  it('roles and scopes: read keys cannot write, write keys can, only admin/manager delete', async () => {
    const ro = api(ctx.app, { apiKey: await t.apiKey(['contacts:read']) });
    const rw = api(ctx.app, { apiKey: await t.apiKey(['contacts:write']) });
    expect((await ro.get('/v1/contacts')).statusCode).toBe(200);
    expect((await ro.post('/v1/contacts', { phone: '9876543210' })).statusCode).toBe(403);
    const c = await rw.post('/v1/contacts', { phone: '9876543210' });
    expect(c.statusCode).toBe(201);
    expect((await rw.get(`/v1/contacts/${c.json().id}`)).statusCode).toBe(403);
    expect((await rw.delete(`/v1/contacts/${c.json().id}`)).statusCode).toBe(401);
    expect((await api(ctx.app, { bearer: t.agent }).delete(`/v1/contacts/${c.json().id}`)).statusCode).toBe(403);
    expect((await api(ctx.app, { bearer: t.manager }).delete(`/v1/contacts/${c.json().id}`)).statusCode).toBe(200);
    expect((await api(ctx.app, null).get('/v1/contacts')).statusCode).toBe(401);
  });
});

describe('contacts: patch / delete / restore / tags', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin }); });

  it('partial update merges custom fields (null removes), changes lifecycle, adds/removes tags and records activities + audit', async () => {
    const c = (await admin.post('/v1/contacts', { phone: '9876543210', name: 'Old', customFields: { city: 'Delhi', webinar_tag: '21Sep', utm_source: 'ig' }, tags: ['VIP'] })).json();
    const r = await admin.patch(`/v1/contacts/${c.id}`, {
      name: 'New', lifecycle: 'customer', whatsapp: '9876543299',
      customFields: { webinar_tag: null, city: 'Pune', 'Lead Source': 'ads' },
      tags: { add: ['Gold', 'VIP'], remove: ['vip'] },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: 'New', lifecycle: 'customer', whatsapp: '+919876543299', customFields: { city: 'Pune', lead_source: 'ads', utm_source: 'ig' } });
    expect(r.json().customFields.webinar_tag).toBeUndefined();
    expect(r.json().tags.map((x: { name: string }) => x.name)).toEqual(['Gold']);
    const acts = (await admin.get(`/v1/contacts/${c.id}/activities?limit=50`)).json().data as { type: string; data: Record<string, unknown> }[];
    const types = acts.map(a => a.type).sort();
    expect(types).toEqual(['field_changed', 'field_changed', 'field_changed', 'field_changed', 'field_changed', 'lifecycle_changed', 'tag_added', 'tag_added', 'tag_removed'].sort());
    expect(acts.find(a => a.type === 'lifecycle_changed')!.data).toEqual({ before: 'lead', after: 'customer' });
    expect(acts.find(a => a.data.field === 'cf.city')!.data).toEqual({ field: 'cf.city', before: 'Delhi', after: 'Pune' });
    expect(acts.find(a => a.data.field === 'cf.webinar_tag')!.data).toMatchObject({ before: '21Sep', after: null });
    const { rows } = await ctx.pool.query(`select action from audit_log where entity_id = $1 order by id`, [c.id]);
    expect(rows.map(x => x.action)).toEqual(['contact.create', 'contact.update']);
    // no-op patch writes no activities
    const before = acts.length;
    await admin.patch(`/v1/contacts/${c.id}`, { name: 'New', customFields: { city: 'Pune' } });
    expect((await admin.get(`/v1/contacts/${c.id}/activities?limit=50`)).json().data.length).toBe(before);
  });

  it('identity changes: conflicts with another contact, cannot drop the last identity, whatsapp collapses when equal to new phone', async () => {
    const a = (await admin.post('/v1/contacts', { phone: '9876543210', whatsapp: '9876543211' })).json();
    await admin.post('/v1/contacts', { phone: '9876543299', email: 'taken@x.com' });
    const clash = await admin.patch(`/v1/contacts/${a.id}`, { email: 'TAKEN@x.com' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().details.by).toBe('email');
    expect((await admin.patch(`/v1/contacts/${a.id}`, { phone: null })).statusCode).toBe(400);
    const moved = (await admin.patch(`/v1/contacts/${a.id}`, { phone: '9876543211' })).json();
    expect(moved.phone).toBe('+919876543211');
    expect(moved.whatsapp).toBe('+919876543211');
    const { rows } = await ctx.pool.query(`select whatsapp_e164 from contacts where id = $1`, [a.id]);
    expect(rows[0].whatsapp_e164).toBeNull();
    expect((await admin.patch(`/v1/contacts/${a.id}`, { email: 'me@x.com', phone: null })).statusCode).toBe(200);
  });

  it('soft delete hides the contact, restore re-checks uniqueness', async () => {
    const c = (await admin.post('/v1/contacts', { phone: '9876543210', email: 'a@b.com' })).json();
    expect((await admin.delete(`/v1/contacts/${c.id}`)).statusCode).toBe(200);
    expect((await api(ctx.app, { bearer: t.agent }).get(`/v1/contacts/${c.id}`)).statusCode).toBe(404);
    expect((await admin.get(`/v1/contacts/${c.id}`)).json().deletedAt).toBeTruthy();
    expect((await admin.get('/v1/contacts')).json().data.length).toBe(0);
    expect((await admin.patch(`/v1/contacts/${c.id}`, { name: 'x' })).statusCode).toBe(404);
    const again = (await admin.post('/v1/contacts', { phone: '9876543210' })).json();
    const blocked = await admin.post(`/v1/contacts/${c.id}/restore`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().details.existingId).toBe(again.id);
    await admin.delete(`/v1/contacts/${again.id}`);
    await admin.post('/v1/suppressions', { email: 'a@b.com' });
    const restored = await admin.post(`/v1/contacts/${c.id}/restore`);
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ deletedAt: null, suppressed: true });
  });

  it('tag sub-resource: replace, add, remove', async () => {
    const c = (await admin.post('/v1/contacts', { phone: '9876543210', tags: ['A', 'B'] })).json();
    const names = (r: { tags: { name: string }[] }) => r.tags.map(x => x.name).sort();
    expect(names((await admin.put(`/v1/contacts/${c.id}/tags`, { tags: ['B', 'C'] })).json())).toEqual(['B', 'C']);
    expect(names((await admin.post(`/v1/contacts/${c.id}/tags`, { tags: ['a'] })).json())).toEqual(['A', 'B', 'C']);
    const tagB = (await admin.get('/v1/tags')).json().find((x: { name: string }) => x.name === 'B');
    expect(names((await admin.delete(`/v1/contacts/${c.id}/tags/${tagB.id}`)).json())).toEqual(['A', 'C']);
    const acts = (await admin.get(`/v1/contacts/${c.id}/activities`)).json().data as { type: string }[];
    expect(acts.filter(a => a.type === 'tag_added').length).toBe(4);
    expect(acts.filter(a => a.type === 'tag_removed').length).toBe(2);
    expect((await admin.put('/v1/contacts/00000000-0000-7000-8000-000000000000/tags', { tags: ['x'] })).statusCode).toBe(404);
  });
});

describe('contacts: notes / activities / personal information', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  let contactId: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); admin = api(ctx.app, { bearer: t.admin });
    contactId = (await admin.post('/v1/contacts', { phone: '9876543210' })).json().id;
  });

  it('notes CRUD writes a note_added activity', async () => {
    const n = await admin.post(`/v1/contacts/${contactId}/notes`, { body: 'Called, interested in AOE Gold' });
    expect(n.statusCode).toBe(201);
    expect(n.json()).toMatchObject({ contactId, pinned: false, createdBy: t.adminId });
    await admin.post(`/v1/contacts/${contactId}/notes`, { body: 'Second', pinned: true });
    const list = (await admin.get(`/v1/contacts/${contactId}/notes`)).json();
    expect(list.map((x: { body: string }) => x.body)).toEqual(['Second', 'Called, interested in AOE Gold']);
    expect((await admin.patch(`/v1/contacts/${contactId}/notes/${n.json().id}`, { pinned: true, body: 'Edited' })).json()).toMatchObject({ pinned: true, body: 'Edited' });
    expect((await admin.delete(`/v1/contacts/${contactId}/notes/${n.json().id}`)).statusCode).toBe(200);
    expect((await admin.delete(`/v1/contacts/${contactId}/notes/${n.json().id}`)).statusCode).toBe(404);
    const acts = (await admin.get(`/v1/contacts/${contactId}/activities?type=note_added`)).json();
    expect(acts.data.length).toBe(2);
    expect((await admin.post('/v1/contacts/00000000-0000-7000-8000-000000000000/notes', { body: 'x' })).statusCode).toBe(404);
  });

  it('activities: custom entries, keyset pagination by occurred_at', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await admin.post(`/v1/contacts/${contactId}/activities`, { title: `Call ${i}`, occurredAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), data: { i } });
      expect(r.statusCode).toBe(201);
      expect(r.json()).toMatchObject({ type: 'custom', title: `Call ${i}`, actorType: 'user', actorId: t.adminId });
    }
    const p1 = (await admin.get(`/v1/contacts/${contactId}/activities?limit=2&type=custom`)).json();
    expect(p1.data.map((a: { title: string }) => a.title)).toEqual(['Call 4', 'Call 3']);
    expect(p1.pageInfo.hasMore).toBe(true);
    const p2 = (await admin.get(`/v1/contacts/${contactId}/activities?limit=2&type=custom&cursor=${p1.pageInfo.nextCursor}`)).json();
    expect(p2.data.map((a: { title: string }) => a.title)).toEqual(['Call 2', 'Call 1']);
    const p3 = (await admin.get(`/v1/contacts/${contactId}/activities?limit=2&type=custom&cursor=${p2.pageInfo.nextCursor}`)).json();
    expect(p3.data.map((a: { title: string }) => a.title)).toEqual(['Call 0']);
    expect(p3.pageInfo.hasMore).toBe(false);
  });

  it('personal information: defaults, upsert, validation', async () => {
    const empty = (await admin.get(`/v1/contacts/${contactId}/personal-information`)).json();
    expect(empty).toMatchObject({ contactId, health: null, onWhatsapp: null, updatedAt: null });
    const put = await admin.put(`/v1/contacts/${contactId}/personal-information`, { health: 7, money: 3, onWhatsapp: true, remark: 'ok' });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ health: 7, money: 3, onWhatsapp: true, remark: 'ok', updatedBy: t.adminId });
    const again = (await admin.put(`/v1/contacts/${contactId}/personal-information`, { health: 9, remark: null })).json();
    expect(again).toMatchObject({ health: 9, money: 3, remark: null });
    expect((await admin.put(`/v1/contacts/${contactId}/personal-information`, { health: 11 })).statusCode).toBe(400);
    const [row] = (await ctx.app.db.execute(sql`select count(*)::int as n from personal_information`)).rows as { n: number }[];
    expect(row!.n).toBe(1);
  });
});
