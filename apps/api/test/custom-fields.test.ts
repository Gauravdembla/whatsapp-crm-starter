import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields } from './contacts-helpers.js';

describe('custom-fields', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); t = await seedAuth(ctx.app); await seedCustomFields(ctx.app); });

  it('lists the seeded definitions with storage info for any authenticated principal', async () => {
    const r = await api(ctx.app, { bearer: t.agent }).get('/v1/custom-fields');
    expect(r.statusCode).toBe(200);
    const defs = r.json() as { key: string; storage: string; columnName: string | null; isSystem: boolean }[];
    expect(defs.length).toBe(35);
    expect(defs.filter(d => d.storage === 'column').length).toBe(11);
    expect(defs.find(d => d.key === 'lead_source')).toMatchObject({ storage: 'column', columnName: 'lead_source', isSystem: true });
    const key = await t.apiKey(['contacts:read']);
    expect((await api(ctx.app, { apiKey: key }).get('/v1/custom-fields')).statusCode).toBe(200);
    expect((await api(ctx.app, null).get('/v1/custom-fields')).statusCode).toBe(401);
  });

  it('creates jsonb definitions with a slug key, enforces uniqueness, and rejects agents / unscoped keys', async () => {
    const mgr = api(ctx.app, { bearer: t.manager });
    const r = await mgr.post('/v1/custom-fields', { label: 'Favourite Colour!', type: 'string', showInTable: true });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ key: 'favourite_colour', storage: 'jsonb', columnName: null, showInTable: true, position: 35 });
    const dupe = await mgr.post('/v1/custom-fields', { label: 'favourite colour' });
    expect(dupe.statusCode).toBe(409);
    expect(dupe.json()).toMatchObject({ title: 'custom_field_exists', details: { existingId: r.json().id } });
    expect((await mgr.post('/v1/custom-fields', { label: 'Lead Source' })).statusCode).toBe(409);
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/custom-fields', { label: 'X' })).statusCode).toBe(403);
    const readKey = await t.apiKey(['contacts:read']);
    expect((await api(ctx.app, { apiKey: readKey }).post('/v1/custom-fields', { label: 'X' })).statusCode).toBe(403);
    const writeKey = await t.apiKey(['custom_fields:write']);
    expect((await api(ctx.app, { apiKey: writeKey }).post('/v1/custom-fields', { label: 'From n8n' })).statusCode).toBe(201);
  });

  it('patches label/showInTable/position/isSensitive; type changes only while no values exist', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const created = (await admin.post('/v1/custom-fields', { label: 'Score' })).json();
    const p = await admin.patch(`/v1/custom-fields/${created.id}`, { label: 'Lead Score', showInTable: true, position: 3, isSensitive: true, type: 'number' });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ label: 'Lead Score', key: 'score', showInTable: true, position: 3, isSensitive: true, type: 'number' });
    await admin.post('/v1/contacts', { phone: '9876543210', customFields: { score: 7 } });
    const blocked = await admin.patch(`/v1/custom-fields/${created.id}`, { type: 'string' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().title).toBe('custom_field_has_values');
    const defs = (await admin.get('/v1/custom-fields')).json() as { key: string; id: string }[];
    const promoted = defs.find(d => d.key === 'city')!;
    expect((await admin.patch(`/v1/custom-fields/${promoted.id}`, { type: 'number' })).statusCode).toBe(400);
    expect((await admin.patch(`/v1/custom-fields/${promoted.id}`, { label: 'Lead Score' })).statusCode).toBe(409);
  });

  it('archives (soft) jsonb definitions, refuses system fields, hides archived from the default list', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const created = (await admin.post('/v1/custom-fields', { label: 'Temp' })).json();
    expect((await admin.delete(`/v1/custom-fields/${created.id}`)).statusCode).toBe(200);
    const visible = (await admin.get('/v1/custom-fields')).json() as { id: string }[];
    expect(visible.some(d => d.id === created.id)).toBe(false);
    const all = (await admin.get('/v1/custom-fields?includeArchived=true')).json() as { id: string; key: string; archivedAt: string | null }[];
    expect(all.find(d => d.id === created.id)?.archivedAt).toBeTruthy();
    const promoted = all.find(d => d.key === 'agency')!;
    expect((await admin.delete(`/v1/custom-fields/${promoted.id}`)).statusCode).toBe(400);
    expect((await admin.patch(`/v1/custom-fields/${created.id}`, { label: 'Nope' })).statusCode).toBe(400);
  });

  it('creates an expression index concurrently for jsonb fields (admin only)', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const created = (await admin.post('/v1/custom-fields', { label: 'Tag Mango Plan' })).json();
    expect((await api(ctx.app, { bearer: t.manager }).post(`/v1/custom-fields/${created.id}/index`)).statusCode).toBe(403);
    const r = await admin.post(`/v1/custom-fields/${created.id}/index`);
    expect(r.statusCode).toBe(200);
    expect(r.json().indexName).toBe('contacts_attr_tag_mango_plan_ix');
    const { rows } = await ctx.pool.query(`select indexdef from pg_indexes where indexname = 'contacts_attr_tag_mango_plan_ix'`);
    expect(rows[0].indexdef).toContain(`(attributes ->> 'tag_mango_plan'`);
    expect((await admin.post(`/v1/custom-fields/${created.id}/index`)).statusCode).toBe(200);
    const promoted = ((await admin.get('/v1/custom-fields')).json() as { key: string; id: string }[]).find(d => d.key === 'city')!;
    expect((await admin.post(`/v1/custom-fields/${promoted.id}/index`)).statusCode).toBe(400);
    await ctx.pool.query('drop index if exists contacts_attr_tag_mango_plan_ix');
  });
});
