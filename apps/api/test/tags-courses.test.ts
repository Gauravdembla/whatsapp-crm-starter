import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields } from './contacts-helpers.js';

describe('tags', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); });

  it('creates tags with case-insensitive uniqueness and lists usage counts', async () => {
    const agent = api(ctx.app, { bearer: t.agent });
    const r = await agent.post('/v1/tags', { name: ' AOE - Gold Members ', color: '#ffaa00' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ name: 'AOE - Gold Members', color: '#ffaa00', contactCount: 0 });
    const dupe = await agent.post('/v1/tags', { name: 'aoe - gold members' });
    expect(dupe.statusCode).toBe(409);
    expect(dupe.json().title).toBe('tag_exists');
    expect((await agent.post('/v1/tags', { name: 'x', color: 'red' })).statusCode).toBe(400);
    await agent.post('/v1/contacts', { phone: '9876543210', tags: ['AOE - Gold Members', 'New Tag'] });
    const list = (await agent.get('/v1/tags')).json() as { name: string; contactCount: number }[];
    expect(list.map(x => [x.name, x.contactCount])).toEqual([['AOE - Gold Members', 1], ['New Tag', 1]]);
    expect((await api(ctx.app, null).get('/v1/tags')).statusCode).toBe(401);
  });

  it('patches names, refuses renaming onto an existing tag', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const a = (await admin.post('/v1/tags', { name: 'A' })).json();
    await admin.post('/v1/tags', { name: 'B' });
    expect((await admin.patch(`/v1/tags/${a.id}`, { name: 'b' })).statusCode).toBe(409);
    const p = await admin.patch(`/v1/tags/${a.id}`, { name: 'A2', color: null });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ name: 'A2', color: null });
  });

  it('deletes: in-use tags need force=true; agents and unscoped keys cannot delete', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const tag = (await admin.post('/v1/tags', { name: 'Used' })).json();
    await admin.post('/v1/contacts', { phone: '9876543210', tags: ['Used'] });
    await admin.post('/v1/contacts', { phone: '9876543211', tags: ['Used'] });
    const blocked = await admin.delete(`/v1/tags/${tag.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ title: 'tag_in_use', details: { usage: 2 } });
    expect((await api(ctx.app, { bearer: t.agent }).delete(`/v1/tags/${tag.id}?force=true`)).statusCode).toBe(403);
    const key = await t.apiKey(['tags:write']);
    const forced = await api(ctx.app, { apiKey: key }).delete(`/v1/tags/${tag.id}?force=true`);
    expect(forced.statusCode).toBe(200);
    expect(forced.json()).toEqual({ ok: true, removedFrom: 2 });
    expect((await admin.get(`/v1/tags/${tag.id}`)).statusCode).toBe(404);
    const c = (await admin.get('/v1/contacts')).json();
    expect(c.data[0].tags).toEqual([]);
  });
});

describe('courses', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); });

  it('CRUD with unique names; delete blocked while enrolments exist', async () => {
    const mgr = api(ctx.app, { bearer: t.manager });
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/courses', { name: 'X' })).statusCode).toBe(403);
    const c = await mgr.post('/v1/courses', { name: 'Acme 3 Hours Workshop', code: 'AOE3' });
    expect(c.statusCode).toBe(201);
    expect((await mgr.post('/v1/courses', { name: 'acme 3 hours workshop' })).statusCode).toBe(409);
    const p = await mgr.patch(`/v1/courses/${c.json().id}`, { active: false, code: null });
    expect(p.json()).toMatchObject({ active: false, code: null });
    expect(((await mgr.get('/v1/courses')).json() as unknown[]).length).toBe(0);
    expect(((await mgr.get('/v1/courses?includeInactive=true')).json() as unknown[]).length).toBe(1);
    const contact = (await mgr.post('/v1/contacts', { phone: '9876543210' })).json();
    const e = await mgr.post(`/v1/contacts/${contact.id}/enrolments`, { courseId: c.json().id, source: 'tagmango' });
    expect(e.statusCode).toBe(201);
    expect(e.json()).toMatchObject({ status: 'enrolled', course: { name: 'Acme 3 Hours Workshop' } });
    expect((await mgr.post(`/v1/contacts/${contact.id}/enrolments`, { courseId: c.json().id })).statusCode).toBe(409);
    expect((await mgr.get(`/v1/courses/${c.json().id}`)).json().enrolmentCount).toBe(1);
    const blocked = await mgr.delete(`/v1/courses/${c.json().id}`);
    expect(blocked.statusCode).toBe(409);
    expect((await mgr.delete(`/v1/contacts/${contact.id}/enrolments/${e.json().id}`)).statusCode).toBe(200);
    expect((await mgr.delete(`/v1/courses/${c.json().id}`)).statusCode).toBe(200);
    expect((await mgr.get(`/v1/courses/${c.json().id}`)).statusCode).toBe(404);
  });
});
