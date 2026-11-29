import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const TABS = ['25-09-2026', 'Unsubscribers', 'WABA Details', '26-09-2026-Eve', 'Credentials', '26-09-2026', '03-10-2025'];
const ROWS: string[][] = [
  ['Batch data for 26 Sep'],
  ['Batch', 'Name', 'Mobile'],
  ['B-1', 'Existing', '9000000000'],
  ['B-1', 'Asha New', '98765 43210'],
  ['B-1', 'Asha Again', '9876543210'],
  ['B-2', 'Blocked', '9876500001'],
  ['B-2', 'Bad', '12'],
];

describe('sheet sync: add the people a tab has that the CRM does not', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'sheet-1', privateKey } });
    const put = await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/sources', headers: bearer(admin), payload: { sources: [
      { id: 'batch-march', kind: 'history', label: 'Batch Data - March 2025', spreadsheetId: 'sheet-march-1' },
      { id: 'unsubscribers', kind: 'suppressions', label: 'Unsubs', spreadsheetId: 'sheet-march-1', tab: 'Unsubscribers' },
    ] } });
    expect(put.statusCode, put.body).toBe(200);
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600, token_type: 'Bearer' });
      if (req.url.startsWith(`${SHEETS_API}/sheet-march-1?`)) return json(200, { spreadsheetId: 'sheet-march-1', sheets: TABS.map((title) => ({ properties: { title } })) });
      if (req.url.includes('/values/')) return json(200, { values: ROWS });
      return json(404, {});
    });
  });

  const start = (payload: Record<string, unknown>, token = admin) =>
    ctx.app.inject({ method: 'POST', url: '/v1/sheet-sync/sources/batch-march/missing-contacts', headers: bearer(token), payload });
  const run = async (payload: { tab: string; dryRun: boolean }) => {
    const r = await start(payload);
    expect(r.statusCode, r.body).toBe(202);
    const { jobId } = r.json() as { jobId: string };
    await runJob(ctx.app, QUEUES.sheetMissingContacts, { jobId, sourceId: 'batch-march', ...payload });
    return (await q<{ status: string; result: Record<string, unknown> }>(ctx.app, 'select status, result from jobs where id = $1', [jobId]))[0]!;
  };

  it('lists only tabs people can come from', async () => {
    const r = await ctx.app.inject({ method: 'GET', url: '/v1/sheet-sync/sources/batch-march/tabs', headers: bearer(admin) });
    expect(r.json().tabs.map((t: { name: string }) => t.name)).toEqual(['26-09-2026-Eve', '26-09-2026', '25-09-2026', '03-10-2025']);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/sheet-sync/sources/unsubscribers/tabs', headers: bearer(admin) })).statusCode).toBe(400);
    expect((await start({ tab: 'Unsubscribers', dryRun: true })).statusCode).toBe(400);
    expect((await start({ tab: 'WABA Details', dryRun: true })).statusCode).toBe(400);
    const agent = await loginAs(ctx.app, 'agent');
    expect((await start({ tab: '26-09-2026', dryRun: true }, agent)).statusCode).toBe(403);
  });

  it('counts on a dry run, then creates the missing people as leads and records the send', async () => {
    const [existing] = await seedContacts(ctx.app, 1);
    await q(ctx.app, `update contacts set phone_e164 = '+919000000000', lead_source = 'Old Source' where id = $1`, [existing!.id]);
    await q(ctx.app, `insert into suppressions (id, phone_e164, source) values (gen_random_uuid(), '+919876500001', 'manual')`);

    const dry = await run({ tab: '26-09-2026', dryRun: true });
    expect(dry.status).toBe('succeeded');
    expect(dry.result).toMatchObject({ rows: 5, invalid: 1, phones: 3, alreadyInCrm: 1, toCreate: 2, created: 0, usage: null });
    expect((await q(ctx.app, 'select id from contacts')).length).toBe(1);

    const real = await run({ tab: '26-09-2026', dryRun: false });
    expect(real.result).toMatchObject({ toCreate: 2, created: 2, suppressed: 1, usage: { matched: 3 } });
    const made = await q<{ name: string; phone_raw: string; lead_source: string; lifecycle: string; suppressed: boolean; used: string }>(ctx.app, `
      select name, phone_raw, lead_source, lifecycle, suppressed_at is not null as suppressed, wa_batch_label as used from contacts where phone_e164 <> '+919000000000' order by phone_e164`);
    expect(made).toEqual([
      { name: 'Blocked', phone_raw: '9876500001', lead_source: 'Batch Data - March 2025', lifecycle: 'lead', suppressed: true, used: '26-09-2026' },
      { name: 'Asha New', phone_raw: '98765 43210', lead_source: 'Batch Data - March 2025', lifecycle: 'lead', suppressed: false, used: '26-09-2026' },
    ]);
    const old = await q<{ lead_source: string; last: Date | null }>(ctx.app, `select lead_source, last_wa_export_at as last from contacts where id = $1`, [existing!.id]);
    expect(old[0]).toMatchObject({ lead_source: 'Old Source' });
    expect(old[0]!.last).not.toBeNull();

    const again = await run({ tab: '26-09-2026', dryRun: false });
    expect(again.result).toMatchObject({ alreadyInCrm: 3, toCreate: 0, created: 0 });
  });
});
