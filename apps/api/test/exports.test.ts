import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exports as exportsTable } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';
import { phone, q, seedContacts } from './messaging-helpers.js';
import { runContactsExport } from '../src/jobs/exports-csv.js';
import { expireExports } from '../src/jobs/maintenance.js';
import { newId } from '../src/lib/ids.js';

describe('exports', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    admin = api(ctx.app, { bearer: t.admin });
  });

  const download = (id: string, token = t.admin) => ctx.app.inject({ method: 'GET', url: `/v1/exports/${id}/download`, headers: { authorization: `Bearer ${token}` } });
  const create = async (body: Record<string, unknown>, who: Api = admin) => {
    const r = await who.post('/v1/exports', body);
    expect(r.statusCode, r.body).toBe(202);
    return r.json() as { exportId: string; jobId: string };
  };
  const run = (e: { exportId: string; jobId: string }) => runContactsExport(ctx.app, { ...e, actor: null });

  it('auth and validation', async () => {
    const target = { where: { field: 'lifecycle', op: 'eq', value: 'lead' } };
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/exports', { target })).statusCode).toBe(403);
    expect((await api(ctx.app, { bearer: t.agent }).get('/v1/exports')).statusCode).toBe(200);
    expect((await api(ctx.app, { apiKey: await t.apiKey(['contacts:read']) }).post('/v1/exports', { target })).statusCode).toBe(403);
    expect((await api(ctx.app, { apiKey: await t.apiKey(['exports:write']) }).post('/v1/exports', { target })).statusCode).toBe(202);
    expect((await admin.post('/v1/exports', { target: { where: { field: 'nope', op: 'eq', value: 1 } } })).statusCode).toBe(400);
    const bad = await admin.post('/v1/exports', { target, fields: ['id', 'cf.nope'] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().detail).toMatch(/Unknown export field "cf.nope"/);
    expect((await admin.post('/v1/exports', { target, format: 'xlsx' })).statusCode).toBe(400);
  });

  it('exports a filtered target with core and cf.* columns, streams the download, then expires', async () => {
    await seedContacts(ctx.app, 12);
    await ctx.pool.query(`update contacts set lead_source = 'facebook', attributes = '{"webinar_tag":"21Sep"}'::jsonb where phone_e164 in ($1, $2, $3)`, [phone(1), phone(4), phone(7)]);
    const c1 = (await admin.get(`/v1/contacts/lookup?phone=${encodeURIComponent(phone(1))}`)).json() as { id: string };
    await admin.post(`/v1/contacts/${c1.id}/tags`, { tags: ['VIP', 'Gold'] });
    const target = { where: { field: 'cf.lead_source', op: 'eq', value: 'facebook' } };
    const e = await create({ target, fields: ['id', 'name', 'phone', 'phoneLegacy', 'lifecycle', 'tags', 'cf.lead_source', 'cf.webinar_tag', 'suppressed'] });
    expect((await admin.get(`/v1/exports/${e.exportId}`)).json()).toMatchObject({ id: e.exportId, kind: 'contacts', status: 'queued', jobId: e.jobId, ready: false, expired: false, filename: `contacts-${e.exportId}.csv` });
    expect((await download(e.exportId)).statusCode).toBe(409);
    expect((await admin.get(`/v1/jobs/${e.jobId}`)).json()).toMatchObject({ type: 'exports.csv', status: 'queued', total: 3 });

    expect(await run(e)).toEqual({ rowCount: 3, cancelled: false });
    const dto = (await admin.get(`/v1/exports/${e.exportId}`)).json();
    expect(dto).toMatchObject({ status: 'succeeded', rowCount: 3, ready: true });
    expect((await admin.get(`/v1/jobs/${e.jobId}`)).json()).toMatchObject({ status: 'succeeded', processed: 3, result: { rowCount: 3 } });
    const r = await download(e.exportId);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toBe(`attachment; filename="contacts-${e.exportId}.csv"`);
    expect(Number(r.headers['content-length'])).toBe(Buffer.byteLength(r.body));
    const lines = r.body.trim().split('\n');
    expect(lines[0]).toBe('id,name,phone,phoneLegacy,lifecycle,tags,Lead Source,Webinar Tag,suppressed');
    expect(lines.length).toBe(4);
    const row1 = lines.find(l => l.includes(phone(1)))!;
    // E.164 values start with `+`, which spreadsheets treat as a formula, so csvSafe prefixes an apostrophe.
    expect(row1).toBe(`${c1.id},Lead 1,'${phone(1)},${phone(1).slice(1)},lead,"Gold|VIP",facebook,21Sep,false`);
    expect(lines.find(l => l.includes(phone(4)))).toMatch(/,Lead 4,.*,lead,,facebook,21Sep,false$/);
    const list = await admin.get('/v1/exports?kind=contacts');
    expect(list.json().data.map((x: { id: string }) => x.id)).toEqual([e.exportId]);

    await ctx.app.db.update(exportsTable).set({ expiresAt: new Date(Date.now() - 1000) });
    const gone = await download(e.exportId);
    expect(gone.statusCode).toBe(410);
    expect(gone.json()).toMatchObject({ title: 'export_expired' });
    expect((await admin.get(`/v1/exports/${e.exportId}`)).json()).toMatchObject({ expired: true, ready: false });
    const path = (await q<{ file_path: string }>(ctx.app, `select file_path from exports where id = $1`, [e.exportId]))[0]!.file_path;
    await access(path);
    expect(await expireExports(ctx.app)).toBe(1);
    await expect(access(path)).rejects.toThrow();
    expect((await q<{ status: string; error: string; file_path: string | null }>(ctx.app, `select status, error, file_path from exports where id = $1`, [e.exportId]))[0]).toEqual({ status: 'failed', error: 'expired', file_path: null });
    expect(await expireExports(ctx.app)).toBe(0);
  });

  it('exports by ids with default fields; cancelled jobs write nothing', async () => {
    await seedContacts(ctx.app, 5);
    const ids = (await q<{ id: string }>(ctx.app, `select id from contacts order by created_at limit 2`)).map(x => x.id);
    const e = await create({ target: { ids } });
    expect(await run(e)).toEqual({ rowCount: 2, cancelled: false });
    const lines = (await download(e.exportId)).body.trim().split('\n');
    expect(lines[0]).toBe('id,name,email,phone,lifecycle,tags,createdAt');
    expect(lines.slice(1).map(l => l.split(',')[0]).sort()).toEqual([...ids].sort());
    expect(lines[1]).toMatch(/,lead,,\d{4}-\d{2}-\d{2}T/);

    const c = await create({ target: { ids } });
    expect((await admin.post(`/v1/jobs/${c.jobId}/cancel`)).statusCode).toBe(200);
    expect(await run(c)).toBeNull();
    expect((await admin.get(`/v1/exports/${c.exportId}`)).json()).toMatchObject({ status: 'cancelled', ready: false });
    expect((await download(c.exportId)).statusCode).toBe(409);
  });

  it('campaign recipient exports written by the messaging job download through the same route', async () => {
    const id = newId();
    const dir = join(ctx.app.config.DATA_DIR, 'exports');
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, `${id}.csv`);
    await writeFile(filePath, 'Name,Mobile,Status\nA,919876543210,sent\n');
    await ctx.app.db.insert(exportsTable).values({ id, kind: 'campaign_recipients', status: 'succeeded', filePath, rowCount: 1, params: { campaignId: newId() }, expiresAt: new Date(Date.now() + 3_600_000) });
    const r = await download(id, t.agent);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toBe(`attachment; filename="campaign_recipients-${id}.csv"`);
    expect(r.body).toBe('Name,Mobile,Status\nA,919876543210,sent\n');
    expect((await download(newId())).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/exports/${id}/download` })).statusCode).toBe(401);
  });
});
