import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { seedAuth, seedCustomFields } from './contacts-helpers.js';
import { bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { detectHeaderRow, parseSpreadsheetId, snapshotTab } from '../src/modules/data-import/sheet-read.js';
import type { AuthContext } from '../src/plugins/auth.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SHEET = 'leads-march-2025-ABCDEFGHIJ';
const URL_ = `https://docs.google.com/spreadsheets/d/${SHEET}/edit?gid=1220813260#gid=1220813260`;

/** A title row above the header, then people the CRM will treat differently. Rows are 1-based sheet rows. */
const leads: string[][] = [
  ['Batch data for March'],
  ['Full Name', 'Email', 'Mobile', 'Extra'],
  ['Ravi Kumar', 'ravi@example.com', '98765 43210', 'x'],
  ['Existing Person', 'existing@aoe.test', '9876543211', ''],
  ['Cust Omer', 'cust@aoe.test', '9876543217', ''],
  ['Bad Phone', 'bad@aoe.test', '123', ''],
  ['Jane2', 'jane2@aoe.test', '9876543220', ''],
  ['Ravi Again', '', '9876543210', ''],
  ['Supp Ressed', 'sup@aoe.test', '9876543216', ''],
  ['New Lead', 'new@aoe.test', '9876543230', ''],
];
const tabs: Record<string, string[][]> = { Leads: leads, Unsubscribers: [['Mobile'], ['9876543216']] };

describe('data import from Google Sheets', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let H: Record<string, string>;
  let actor: AuthContext;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    H = bearer(t.admin);
    actor = { kind: 'user', id: t.adminId, role: 'admin', email: 'admin@aoe.test' };
    tabs['Leads'] = leads.map((r) => [...r]);
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: H, payload: { clientEmail: 'crm@proj.iam.gserviceaccount.com', spreadsheetId: 'batch-sheet-0123456789', privateKey } });
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600, token_type: 'Bearer' });
      if (!req.url.includes(`/${SHEET}`)) return json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      if (req.url.includes('/values/')) {
        const tab = decodeURIComponent(req.url.split('/values/')[1]!.split('?')[0]!).replace(/^'|'$/g, '');
        return json(200, { values: tabs[tab] ?? [] });
      }
      return json(200, { spreadsheetId: SHEET, properties: { title: 'March leads workbook' }, sheets: Object.keys(tabs).map((title) => ({ properties: { title, gridProperties: { rowCount: 1000 } } })) });
    });
  });

  const addSource = async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/data-import/sources', headers: H, payload: { url: URL_, label: 'March leads' } });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as { id: string; title: string; tabCount: number };
  };
  const queueTab = async (sourceId: string, extra: Record<string, unknown> = {}) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/data-import/queue', headers: H, payload: { items: [{ sourceId, tab: 'Leads' }], ...extra } });
    expect(r.statusCode, r.body).toBe(201);
    const body = r.json() as { queued: { importId: string }[]; skipped: unknown[] };
    expect(body.queued).toHaveLength(1);
    return body.queued[0]!.importId;
  };
  const jobOf = async (importId: string) => (await q<{ job_id: string }>(ctx.app, 'select job_id from import_jobs where id = $1', [importId]))[0]!.job_id;
  const runQueue = async (importId: string) => runJob(ctx.app, QUEUES.dataImportRun, { jobId: await jobOf(importId), importId, actor });
  const getImport = async (id: string) => {
    const r = await ctx.app.inject({ method: 'GET', url: `/v1/data-import/imports/${id}`, headers: H });
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as Record<string, unknown>;
  };
  const seedPeople = async () => {
    await q(ctx.app, `insert into contacts (id, lifecycle, name, phone_e164, phone_national, phone_country, email) values
      (gen_random_uuid(), 'lead', 'Existing Person', '+919876543211', '9876543211', 'IN', null),
      (gen_random_uuid(), 'customer', 'Customer Kept', '+919876543217', '9876543217', 'IN', 'cust@aoe.test')`);
    await q(ctx.app, `insert into suppressions (id, phone_e164, source) values (gen_random_uuid(), '+919876543216', 'manual')`);
  };

  it('reads the link, the header row and the new rows', () => {
    expect(parseSpreadsheetId(URL_)).toBe(SHEET);
    expect(parseSpreadsheetId(SHEET)).toBe(SHEET);
    expect(() => parseSpreadsheetId('https://example.com/x')).toThrow();
    expect(detectHeaderRow(leads)).toBe(2);
    expect(detectHeaderRow([['Name', 'Phone'], ['a', '1']])).toBe(1);
    const snap = snapshotTab(leads, 2, 3);
    expect(snap.headers).toEqual(['__sheet_row', 'Full Name', 'Email', 'Mobile', 'Extra']);
    expect(snap.records[0]).toEqual(['3', 'Ravi Kumar', 'ravi@example.com', '98765 43210', 'x']);
    expect([snap.fromRow, snap.toRow, snap.records.length]).toEqual([3, 10, 8]);
    expect(snapshotTab(leads, 2, 11).records).toHaveLength(0);
  });

  it('adds a sheet by link, refuses one that is not shared, and lists its tabs', async () => {
    const s = await addSource();
    expect(s).toMatchObject({ title: 'March leads workbook', tabCount: 2 });
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/data-import/sources', headers: H, payload: { url: URL_, label: 'Again' } })).statusCode).toBe(409);
    const unshared = await ctx.app.inject({ method: 'POST', url: '/v1/data-import/sources', headers: H, payload: { url: 'https://docs.google.com/spreadsheets/d/not-shared-0123456789ABC/edit', label: 'Private' } });
    expect(unshared.statusCode).toBe(400);
    expect(unshared.json().detail).toContain('crm@proj.iam.gserviceaccount.com');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/data-import/sources', headers: bearer(t.agent), payload: { url: URL_, label: 'x' } })).statusCode).toBe(403);
    const tabsRes = await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}/tabs`, headers: H });
    expect(tabsRes.json().tabs).toEqual([
      { tab: 'Leads', gridRows: 1000, headerRow: null, lastRow: 0, lastImportAt: null, lastImportJobId: null, activeImportId: null, activeImportStatus: null },
      { tab: 'Unsubscribers', gridRows: 1000, headerRow: null, lastRow: 0, lastImportAt: null, lastImportJobId: null, activeImportId: null, activeImportStatus: null },
    ]);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/data-import/sources', headers: H })).json().data[0]).toMatchObject({ label: 'March leads', hasSavedMapping: false });
  });

  it('imports one tab: read → map with a fixed value → check every row → apply only the clean new leads → row log', async () => {
    await seedPeople();
    const s = await addSource();
    const id = await queueTab(s.id);
    expect(await getImport(id)).toMatchObject({ status: 'reading', sourceLabel: 'March leads', queuePosition: 0 });
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/data-import/queue', headers: H, payload: { items: [{ sourceId: s.id, tab: 'Leads' }] } })).json().skipped).toHaveLength(1);

    await runQueue(id);
    const read = await getImport(id);
    expect(read).toMatchObject({ status: 'uploaded', headerRow: 2, fromRow: 3, toRow: 10, rowCountEstimate: 8, headers: ['__sheet_row', 'Full Name', 'Email', 'Mobile', 'Extra'], headerChanged: false });
    expect((read.sampleRows as Record<string, string>[])[0]).toMatchObject({ __sheet_row: '3', Mobile: '98765 43210' });

    const map = (body: Record<string, unknown>) => ctx.app.inject({ method: 'PUT', url: `/v1/imports/${id}/mapping`, headers: H, payload: body });
    const good = { mapping: { 'Full Name': 'name', Email: 'email', Mobile: 'phone' }, constants: { 'cf.primary_lead_source': 'LYF-WHL-DB' }, options: { onConflict: 'skip', skipCustomers: true, skipNameSpecialChars: true } };
    expect((await map({ ...good, mapping: { ...good.mapping, __sheet_row: 'cf.city' } })).statusCode).toBe(400);
    expect((await map({ ...good, constants: { phone: '999' } })).statusCode).toBe(400);
    expect((await map({ ...good, constants: { name: 'Fixed' } })).statusCode).toBe(400);
    const mapped = await map(good);
    expect(mapped.statusCode, mapped.body).toBe(200);
    expect(mapped.json()).toMatchObject({ checked: 8, valid: 7, constants: { 'cf.primary_lead_source': 'LYF-WHL-DB' } });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/imports/${id}/apply`, headers: H })).statusCode).toBe(409);

    const check = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${id}/check`, headers: H });
    expect(check.statusCode, check.body).toBe(202);
    await runJob(ctx.app, QUEUES.contactsImportCheck, { jobId: check.json().jobId, importId: id, actor });
    const checked = await getImport(id);
    expect(checked.status).toBe('checked');
    expect(checked.checkCounts).toEqual({ read: 8, phoneNormalised: 5, insert: 2, existing: 1, customer: 1, invalid_phone: 1, name_special_chars: 1, duplicate_in_sheet: 1, suppressed: 1 });
    const customers = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${id}/staged?outcome=customer`, headers: H })).json().data;
    expect(customers).toHaveLength(1);
    expect(customers[0]).toMatchObject({ sheetRow: 5, name: 'Cust Omer', phone: '+919876543217', reason: 'Already a customer; not changed' });
    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/imports/${id}/staged.csv?outcome=name_special_chars`, headers: H });
    expect(csv.body.split('\n')[0]).toBe('sheet_row,outcome,reason,Full Name,Email,Mobile,Extra');
    expect(csv.body).toContain('7,name_special_chars');
    expect((await q(ctx.app, `select 1 from contacts where phone_e164 = '+919876543230'`)).length).toBe(0);

    const apply = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${id}/apply`, headers: H });
    expect(apply.statusCode, apply.body).toBe(202);
    await runJob(ctx.app, QUEUES.contactsImport, { jobId: apply.json().jobId, importId: id, actor });
    expect(await getImport(id)).toMatchObject({ status: 'succeeded', inserted: 2, updated: 0 });
    const made = await q<{ name: string; phone_raw: string; primary_lead_source: string; lifecycle: string }>(ctx.app, `select name, phone_raw, primary_lead_source, lifecycle from contacts where phone_e164 in ('+919876543210', '+919876543230') order by name`);
    expect(made).toEqual([
      { name: 'New Lead', phone_raw: '9876543230', primary_lead_source: 'LYF-WHL-DB', lifecycle: 'lead' },
      { name: 'Ravi Kumar', phone_raw: '98765 43210', primary_lead_source: 'LYF-WHL-DB', lifecycle: 'lead' },
    ]);
    const untouched = await q<{ name: string; lifecycle: string; primary_lead_source: string | null }>(ctx.app, `select name, lifecycle, primary_lead_source from contacts where phone_e164 in ('+919876543211', '+919876543217') order by name`);
    expect(untouched).toEqual([{ name: 'Customer Kept', lifecycle: 'customer', primary_lead_source: null }, { name: 'Existing Person', lifecycle: 'lead', primary_lead_source: null }]);
    expect((await q<{ title: string }>(ctx.app, `select title from activities where type = 'imported' limit 1`))[0]?.title).toBe('Imported from Google Sheet March leads / Leads');

    const log = await q<{ last_row: number; header_row: number; header: string[] }>(ctx.app, `select last_row, header_row, header from sheet_import_tabs where source_id = $1 and tab = 'Leads'`, [s.id]);
    expect(log[0]).toEqual({ last_row: 10, header_row: 2, header: ['Full Name', 'Email', 'Mobile', 'Extra'] });
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}`, headers: H })).json()).toMatchObject({ hasSavedMapping: true, savedConstants: { 'cf.primary_lead_source': 'LYF-WHL-DB' } });
    const tabList = (await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}/tabs`, headers: H })).json().tabs;
    expect(tabList[0]).toMatchObject({ tab: 'Leads', lastRow: 10, headerRow: 2, activeImportId: null });
    expect(tabList[0].lastImportAt).not.toBeNull();
  });

  it('next time reads only the new rows, uses the saved mapping, and imports by itself when asked to', async () => {
    await seedPeople();
    const s = await addSource();
    const first = await queueTab(s.id);
    await runQueue(first);
    const good = { mapping: { 'Full Name': 'name', Email: 'email', Mobile: 'phone' }, constants: { 'cf.primary_lead_source': 'LYF-WHL-DB' }, options: { onConflict: 'skip', skipCustomers: true, skipNameSpecialChars: true } };
    await ctx.app.inject({ method: 'PUT', url: `/v1/imports/${first}/mapping`, headers: H, payload: good });
    const check = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${first}/check`, headers: H });
    await runJob(ctx.app, QUEUES.contactsImportCheck, { jobId: check.json().jobId, importId: first, actor });
    const apply = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${first}/apply`, headers: H });
    await runJob(ctx.app, QUEUES.contactsImport, { jobId: apply.json().jobId, importId: first, actor });

    tabs['Leads']!.push(['Later One', 'later1@aoe.test', '9876543241', ''], ['Later Two', '', '9876543242', ''], ['Ravi Kumar', 'ravi@example.com', '9876543210', 'again']);
    const second = await queueTab(s.id, { autoApply: true });
    await runQueue(second);
    const done = await getImport(second);
    expect(done).toMatchObject({ status: 'succeeded', fromRow: 11, toRow: 13, rowCountEstimate: 3, inserted: 2, autoApply: true });
    expect(done.checkCounts).toEqual({ read: 3, phoneNormalised: 3, insert: 2, existing: 1 });
    expect((await q(ctx.app, `select 1 from contacts where phone_e164 in ('+919876543241', '+919876543242')`)).length).toBe(2);
    expect((await q<{ last_row: number }>(ctx.app, `select last_row from sheet_import_tabs where source_id = $1`, [s.id]))[0]!.last_row).toBe(13);

    const third = await queueTab(s.id);
    await runQueue(third);
    expect(await getImport(third)).toMatchObject({ status: 'succeeded', rowCountEstimate: 0, toRow: 13, checkCounts: { read: 0 } });

    tabs['Leads']![1] = ['Full Name', 'Email', 'Phone', 'Extra'];
    tabs['Leads']!.push(['Renamed Header', '', '9876543250', '']);
    const fourth = await queueTab(s.id);
    await runQueue(fourth);
    const stuck = await getImport(fourth);
    expect(stuck).toMatchObject({ status: 'uploaded', headerChanged: true, fromRow: 14, toRow: 14 });
    expect(stuck.error).toContain('no longer fits');
    const history = (await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}/history?tab=Leads`, headers: H })).json().data;
    expect(history.map((h: { fromRow: number; toRow: number }) => [h.fromRow, h.toRow])).toEqual([[14, 14], [14, 13], [11, 13], [3, 10]]);
  });

  it('a queued tab can be removed before it is read, and the queue can be paused', async () => {
    const s = await addSource();
    const id = await queueTab(s.id);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/data-import/queue/state', headers: H })).json()).toEqual({ paused: false, waiting: 1, running: 0 });
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/data-import/queue/pause', headers: H, payload: { paused: true } })).json().paused).toBe(true);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/data-import/queue/${id}`, headers: H })).statusCode).toBe(200);
    expect(await getImport(id)).toMatchObject({ status: 'cancelled' });
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/data-import/queue/${id}`, headers: H })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/data-import/sources/${s.id}`, headers: H })).statusCode).toBe(409);

    // A checked import can be cancelled from the platform: nothing is written and the tab is free again.
    const again = await queueTab(s.id);
    await ctx.app.inject({ method: 'POST', url: '/v1/data-import/queue/pause', headers: H, payload: { paused: false } });
    await runQueue(again);
    expect(await getImport(again)).toMatchObject({ status: 'uploaded' });
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}/tabs`, headers: H })).json().tabs[0]).toMatchObject({ activeImportId: again, activeImportStatus: 'uploaded' });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/data-import/imports/${again}/cancel`, headers: H })).statusCode).toBe(200);
    expect(await getImport(again)).toMatchObject({ status: 'cancelled' });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/data-import/imports/${again}/cancel`, headers: H })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/data-import/sources/${s.id}/tabs`, headers: H })).json().tabs[0].activeImportId).toBeNull();
    await ctx.app.inject({ method: 'POST', url: '/v1/data-import/queue/pause', headers: H, payload: { paused: false } });
  });
});
