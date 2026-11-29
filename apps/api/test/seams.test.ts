import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { apiKeys, domainEvents } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields } from './contacts-helpers.js';
import { fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { createConnection, fakeProvider, insertTemplate, phone, q, runJob, seedContacts, VALID_PARAMS } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { exportRunToSheet } from '../src/jobs/batch-reserve.js';
import { fanoutEvent, deliverWebhook } from '../src/jobs/events.js';
import { slidingWindow } from '../src/plugins/api-key-rate-limit.js';
import { pgArray } from '../src/lib/sql.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

describe('seams between modules', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let H: Record<string, string>;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    H = { authorization: `Bearer ${t.admin}` };
    ctx.app.apiKeyRateLimit.reset();
  });
  afterEach(restoreFetch);

  it('campaign with a filter audience materialises the matching contacts in chunks', async () => {
    fakeProvider();
    const conn = await createConnection(ctx.app, H);
    const templateId = await insertTemplate(ctx.app, conn.id);
    await seedContacts(ctx.app, 30);
    await ctx.pool.query(`update contacts set lead_source = 'facebook' where phone_e164 in ($1, $2, $3)`, [phone(1), phone(5), phone(9)]);
    await ctx.pool.query(`update contacts set lead_source = 'facebook', suppressed_at = now() where phone_e164 = $1`, [phone(7)]);
    const bad = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: 'Bad filter', connectionId: conn.id, templateId, ...VALID_PARAMS, audience: { type: 'filter', filter: { where: { field: 'nope', op: 'eq', value: 1 } } } } });
    expect(bad.statusCode).toBe(400);
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: {
      name: 'FB leads', connectionId: conn.id, templateId, ...VALID_PARAMS,
      audience: { type: 'filter', filter: { where: { and: [{ field: 'lifecycle', op: 'eq', value: 'lead' }, { field: 'cf.lead_source', op: 'eq', value: 'facebook' }] } } },
    } });
    expect(r.statusCode, r.body).toBe(201);
    const c = r.json() as { id: string };
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/submit`, headers: H })).statusCode).toBe(200);
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c.id });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c.id });
    const rows = await q<{ phone_e164: string; status: string; error_title: string | null }>(ctx.app, `select phone_e164, status, error_title from campaign_recipients where campaign_id = $1 order by phone_e164`, [c.id]);
    expect(rows.map(x => [x.phone_e164, x.status, x.error_title])).toEqual([
      [phone(1), 'queued', null], [phone(5), 'queued', null], [phone(7), 'skipped', 'suppressed'], [phone(9), 'queued', null],
    ]);
  });

  it('batch run export appends Batch/Name/Mobile rows to a per-run tab through the Google Sheets client', async () => {
    fakeProvider();
    await seedContacts(ctx.app, 12);
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: H, payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-1', privateKey } });
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 12, batchSize: 5, labelPrefix: 'AOE', labelSuffix: 'X', exportTarget: 'sheet' } })).json() as { id: string; jobId: string; runLabel: string | null };
    await runJob(ctx.app, QUEUES.batchReserve, { jobId: run.jobId, runId: run.id });
    const appended: { url: string; body: { values: string[][] } }[] = [];
    const calls = fakeFetch(async (req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 'tok-1', expires_in: 3600 });
      if (req.url.startsWith(`${SHEETS_API}/sheet-1?`)) return json(200, { spreadsheetId: 'sheet-1', properties: { title: 'Batch Data' }, sheets: [{ properties: { title: 'Sheet1' } }] });
      if (req.url.endsWith(':batchUpdate')) { // Three columns (Batch, Name, Mobile): Google's default 26 would fill the file's 10M-cell limit with empty cells.
        expect(JSON.parse(req.body)).toEqual({ requests: [{ addSheet: { properties: { title: expect.any(String), gridProperties: { columnCount: 3 } } } }] }); return json(200, {}); }
      if (req.url.includes(':append')) { appended.push({ url: decodeURIComponent(req.url), body: JSON.parse(req.body) }); return json(200, { updates: { updatedRows: 13 } }); }
      return json(404, {});
    });
    const res = await exportRunToSheet(ctx.app, run.id);
    expect(res).toEqual({ rows: 12, url: 'https://docs.google.com/spreadsheets/d/sheet-1' });
    const d = await q<{ status: string; sheet_tab: string; sheet_spreadsheet_id: string }>(ctx.app, `select status, sheet_tab, sheet_spreadsheet_id from batch_runs where id = $1`, [run.id]);
    expect(d[0]).toEqual({ status: 'exported', sheet_tab: 'X', sheet_spreadsheet_id: 'sheet-1' });
    expect(calls.map(c => c.url.split('?')[0]!.replace(/%27/g, "'").split('/').at(-1))).toEqual(['token', 'sheet-1', 'sheet-1:batchUpdate', expect.stringContaining(':append')]);
    expect(appended.length).toBe(1);
    expect(appended[0]!.url).toContain(`/values/'${d[0]!.sheet_tab}'!A1:append`);
    const values = appended[0]!.body.values;
    expect(values[0]).toEqual(['Batch', 'Name', 'Mobile']);
    expect(values.length).toBe(13);
    expect(values[1]).toEqual(['AOE-Batch-1-B1-B10-X-AOEWEB', 'Lead 0', phone(0).slice(1)]);
    expect(values[12]![0]).toBe('AOE-Batch-3-B1-B10-X-AOEWEB');
  });

  it('contact create / tag / patch / suppress / delete emit domain events that reach a subscription', async () => {
    const admin = api(ctx.app, { bearer: t.admin });
    const sub = await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: H, payload: { name: 'n8n', url: 'https://hooks.example.test/aoe', events: ['contact.created', 'contact.tag_applied', 'contact.lifecycle_changed', 'contact.updated', 'contact.suppressed', 'contact.deleted', 'contact.tag_removed'] } });
    expect(sub.statusCode).toBe(201);
    const c = (await admin.post('/v1/contacts', { name: 'Ravi', phone: '9876543210', tags: ['VIP'], customFields: { city: 'Delhi' } })).json() as { id: string; tags: { id: string }[] };
    await admin.post(`/v1/contacts/${c.id}/tags`, { tags: ['Gold'] });
    await admin.patch(`/v1/contacts/${c.id}`, { lifecycle: 'customer', name: 'Ravi K' });
    await admin.delete(`/v1/contacts/${c.id}/tags/${c.tags[0]!.id}`);
    await admin.post('/v1/suppressions', { phone: '9876543210', reason: 'asked' });
    await admin.delete(`/v1/contacts/${c.id}`);
    const events = await ctx.app.db.select().from(domainEvents).orderBy(domainEvents.eventId);
    expect(events.map(e => e.type)).toEqual(['contact.created', 'contact.tag_applied', 'contact.tag_applied', 'contact.updated', 'contact.lifecycle_changed', 'contact.tag_removed', 'contact.suppressed', 'contact.deleted']);
    expect(events[0]!.payload).toMatchObject({ id: c.id, phone: '+919876543210', name: 'Ravi', lifecycle: 'lead', tags: ['VIP'], customFields: { city: 'Delhi' } });
    expect(events[1]!.payload).toMatchObject({ contactId: c.id, tags: [{ name: 'VIP' }] });
    expect(events[4]!.payload).toMatchObject({ id: c.id, before: 'lead', after: 'customer', name: 'Ravi K' });
    expect(events[6]!.payload).toMatchObject({ contactIds: [c.id], count: 1, phone: '+919876543210', reason: 'asked' });
    expect(events[7]!.payload).toMatchObject({ id: c.id, lifecycle: 'customer' });
    expect(events.every(e => e.actorType === 'user' && e.actorId === t.adminId)).toBe(true);
    const enqueued = await ctx.app.db.execute(sql`select count(*)::int as n from pgboss.job where name = 'events.fanout' and data->>'eventId' = any(${pgArray(events.map(e => e.eventId), 'text')})`);
    expect((enqueued.rows[0] as { n: number }).n).toBe(8);

    const calls = fakeFetch(() => json(200, { ok: true }));
    const ids = await fanoutEvent(ctx.app, events[0]!.eventId);
    await deliverWebhook(ctx.app, ids[0]!);
    expect(calls.length).toBe(1);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ type: 'contact.created', data: { id: c.id, phone: '+919876543210' } });
  });

  it('API keys are limited to rate_limit_per_min with a 429 problem+json response', async () => {
    const raw = await t.apiKey(['contacts:read']);
    await ctx.app.db.update(apiKeys).set({ rateLimitPerMin: 3 });
    const call = () => ctx.app.inject({ method: 'GET', url: '/v1/contacts', headers: { 'x-api-key': raw } });
    for (let i = 0; i < 3; i++) {
      const r = await call();
      expect(r.statusCode).toBe(200);
      expect(r.headers['x-ratelimit-limit']).toBe('3');
      expect(r.headers['x-ratelimit-remaining']).toBe(String(2 - i));
    }
    const blocked = await call();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['content-type']).toContain('application/problem+json');
    expect(blocked.headers['retry-after']).toMatch(/^\d+$/);
    expect(blocked.json()).toMatchObject({ status: 429, title: 'rate_limited', details: { limit: 3 } });
    const asUser = await ctx.app.inject({ method: 'GET', url: '/v1/contacts', headers: H });
    expect(asUser.statusCode).toBe(200);
    expect(asUser.headers['x-ratelimit-limit']).toBeUndefined();
  });

  it('sliding window frees slots as hits age out', () => {
    let now = 0;
    const w = slidingWindow(() => now);
    expect(w.hit('k', 2).allowed).toBe(true);
    now = 30_000; expect(w.hit('k', 2).allowed).toBe(true);
    now = 40_000; expect(w.hit('k', 2)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 20 });
    now = 60_001; expect(w.hit('k', 2)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
    expect(w.hit('other', 2).allowed).toBe(true);
  });
});
