import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { seedAuth, seedCustomFields } from './contacts-helpers.js';
import { bearer } from './platform-helpers.js';
import { q, runJob } from './messaging-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { cleanerPhone } from '../src/modules/imports/cleaner.js';
import type { AuthContext } from '../src/plugins/auth.js';

/** One row per rule of the owner's process, pasted as Google Sheets copies it (tab separated). */
const PASTE = [
  ['Name', 'Email', 'Mobile'],
  ['Ravi Kumar', 'ravi@example.com', '98765 43210'],
  ['Jane2', 'jane2@example.com', '9876543220'],
  ['Bad Mobile', 'bad@example.com', '98765abc10'],
  ['Short Number', 'short@example.com', '9876543'],
  ['Ravi Again', '', '+91 98765-43210'],
  ['Low Digit', 'low@example.com', '915876543210'],
  ['Cust Omer', 'cust@example.com', '9876543217'],
  ['Supp Ressed', 'sup@example.com', '9876543216'],
  ['Existing Person', 'existing@example.com', '9876543211'],
  ['New Lead', 'new@example.com', '919876543230'],
  ['Jane Again', '', '9876543220'],
  ['No Mobile', 'nomobile@example.com', ''],
  ['Odd Email', 'not-an-email', '9876543240'],
  ['Known Email New Number', 'existing@example.com', '9876543250'],
].map((r) => r.join('\t')).join('\n');

describe('Data Cleaner', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let H: Record<string, string>;
  let actor: AuthContext;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    H = bearer(t.admin);
    actor = { kind: 'user', id: t.adminId, role: 'admin', email: 'admin@aoe.test' };
  });

  const paste = (text: string, extra: Record<string, unknown> = {}, headers = H) =>
    ctx.app.inject({ method: 'POST', url: '/v1/imports/paste', headers, payload: { text, ...extra } });

  it('tidies and judges a mobile number the way the sheet does', () => {
    expect(cleanerPhone('98765 43210')).toEqual({ ok: true, digits: '919876543210', e164: '+919876543210', prefixed: true, invalid: false });
    expect(cleanerPhone('+91 98765-43210')).toMatchObject({ ok: true, digits: '919876543210', prefixed: false });
    expect(cleanerPhone('(98765) 43.210')).toMatchObject({ ok: true, digits: '919876543210' });
    expect(cleanerPhone('98765abc10')).toMatchObject({ ok: false, code: 'mobile_special_chars' });
    expect(cleanerPhone('9876543')).toMatchObject({ ok: false, code: 'mobile_length' });
    expect(cleanerPhone('0919876543210')).toMatchObject({ ok: false, code: 'mobile_length' });
    expect(cleanerPhone('915876543210')).toMatchObject({ ok: true, invalid: true });
  });

  it('cleans a paste in the owner\'s order and imports only the clean new leads', async () => {
    await q(ctx.app, `insert into contacts (id, lifecycle, name, email, phone_e164, phone_national, phone_country) values
      (gen_random_uuid(), 'lead', 'Existing Person', 'existing@example.com', '+919876543211', '9876543211', 'IN'),
      (gen_random_uuid(), 'customer', 'Customer Kept', null, '+919876543217', '9876543217', 'IN')`);
    await q(ctx.app, `insert into suppressions (id, phone_e164, source) values (gen_random_uuid(), '+919876543216', 'manual')`);

    const r = await paste(PASTE, { leadSource: 'ASUD-DB' });
    expect(r.statusCode, r.body).toBe(201);
    const imp = r.json();
    expect(imp).toMatchObject({ sourceKind: 'paste', rowCountEstimate: 14, headers: ['__sheet_row', 'Name', 'Email', 'Mobile'], constants: { 'cf.lead_source': 'ASUD-DB' } });
    expect(imp.options).toMatchObject({ cleanerRules: true, skipCustomers: true, skipSuppressed: true, onConflict: 'skip' });
    expect(imp.suggestedMapping).toEqual({ __sheet_row: null, Name: 'name', Email: 'email', Mobile: 'phone' });

    const mapped = await ctx.app.inject({ method: 'PUT', url: `/v1/imports/${imp.id}/mapping`, headers: H, payload: { mapping: { Name: 'name', Email: 'email', Mobile: 'phone' }, options: imp.options, constants: imp.constants } });
    expect(mapped.statusCode, mapped.body).toBe(200);
    const check = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/check`, headers: H });
    expect(check.statusCode, check.body).toBe(202);
    await runJob(ctx.app, QUEUES.contactsImportCheck, { jobId: check.json().jobId, importId: imp.id, actor });

    const done = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}`, headers: H })).json();
    expect(done.status).toBe('checked');
    expect(done.checkCounts).toMatchObject({
      read: 14, insert: 5, existing: 1, customer: 1, suppressed: 1,
      name_special_chars: 1, mobile_special_chars: 1, mobile_length: 2, duplicate_in_sheet: 1, mobile_invalid: 1, mobilePrefixed: 7,
    });
    // "Jane Again" repeats the number of a row already removed for its name, so it is not a duplicate.
    const ins = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged?outcome=insert`, headers: H })).json().data;
    expect(ins.map((x: { sheetRow: number; phone: string; email: string | null }) => [x.sheetRow, x.phone, x.email])).toEqual([[2, '+919876543210', 'ravi@example.com'], [11, '+919876543230', 'new@example.com'], [12, '+919876543220', null], [14, '+919876543240', null], [15, '+919876543250', 'existing@example.com']]);

    const cleanPage = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged?outcome=clean`, headers: H })).json().data;
    expect(cleanPage.map((x: { sheetRow: number }) => x.sheetRow)).toEqual([2, 10, 11, 12, 14, 15]);
    const removedPage = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged?outcome=removed`, headers: H })).json().data;
    expect(removedPage).toHaveLength(8);
    expect(removedPage.find((x: { outcome: string }) => x.outcome === 'duplicate_in_sheet')).toMatchObject({ sheetRow: 6, name: 'Ravi Again', phone: '+919876543210' });
    const clean = await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged.csv?outcome=clean`, headers: H });
    const lines = clean.body.trim().split('\n');
    expect(lines[0]).toBe('Name,Email,Mobile,Lead Source,Name,Email,Mobile');
    expect(lines.slice(1)).toEqual([
      'Ravi Kumar,ravi@example.com,919876543210,ASUD-DB,Ravi Kumar,ravi@example.com,98765 43210',
      'Existing Person,existing@example.com,919876543211,ASUD-DB,Existing Person,existing@example.com,9876543211',
      'New Lead,new@example.com,919876543230,ASUD-DB,New Lead,new@example.com,919876543230',
      'Jane Again,,919876543220,ASUD-DB,Jane Again,,9876543220',
      'Odd Email,,919876543240,ASUD-DB,Odd Email,not-an-email,9876543240',
      // A known email with a new number is fresh data: the email moves to the new number and the older lead goes.
      'Known Email New Number,existing@example.com,919876543250,ASUD-DB,Known Email New Number,existing@example.com,9876543250',
    ]);
    const removed = await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged.csv?outcome=removed`, headers: H });
    expect(removed.body.split('\n')[0]).toBe('pasted_row,outcome,reason,Name,Email,Mobile');
    expect(removed.body.trim().split('\n')).toHaveLength(9);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/imports?sourceKind=paste', headers: H })).json().data.map((i: { id: string }) => i.id)).toEqual([imp.id]);

    const apply = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/apply`, headers: H });
    expect(apply.statusCode, apply.body).toBe(202);
    await runJob(ctx.app, QUEUES.contactsImport, { jobId: apply.json().jobId, importId: imp.id, actor });
    const made = await q<{ name: string; phone_raw: string; lead_source: string }>(ctx.app, `select name, phone_raw, lead_source from contacts where phone_e164 in ('+919876543210', '+919876543230', '+919876543220', '+919876543250') order by name`);
    expect(made).toEqual([
      { name: 'Jane Again', phone_raw: '9876543220', lead_source: 'ASUD-DB' },
      { name: 'Known Email New Number', phone_raw: '9876543250', lead_source: 'ASUD-DB' },
      { name: 'New Lead', phone_raw: '919876543230', lead_source: 'ASUD-DB' },
      { name: 'Ravi Kumar', phone_raw: '98765 43210', lead_source: 'ASUD-DB' },
    ]);
    expect((await q(ctx.app, `select 1 from contacts where phone_e164 in ('+915876543210')`)).length).toBe(0);
    expect((await q<{ deleted: boolean }>(ctx.app, `select deleted_at is not null as deleted from contacts where phone_e164 = '+919876543211'`))[0]).toEqual({ deleted: true });
  });

  it('a paste with no header row gets Name / Email / Mobile from its content, so the email is kept', async () => {
    const r = await paste('Ankur Saxena\tankur@example.com\t918245568543\nPriya Nair\tpriya@example.com\t9876543299\n', { leadSource: 'GD-Personal-DB' });
    expect(r.statusCode, r.body).toBe(201);
    const imp = r.json();
    expect(imp.headers).toEqual(['__sheet_row', 'Name', 'Email', 'Mobile']);
    expect(imp.rowCountEstimate).toBe(2);
    expect(imp.suggestedMapping).toEqual({ __sheet_row: null, Name: 'name', Email: 'email', Mobile: 'phone' });
    expect(imp.sampleRows[0]).toMatchObject({ Name: 'Ankur Saxena', Email: 'ankur@example.com', Mobile: '918245568543' });
  });

  it('fresh data wins: a known email moves to the new number and the older lead is deleted; a customer keeps it and gains a WhatsApp number', async () => {
    await q(ctx.app, `insert into contacts (id, lifecycle, name, email, phone_e164, phone_national, phone_country) values
      (gen_random_uuid(), 'lead', 'Old Lead', 'old@example.com', '+919876543201', '9876543201', 'IN'),
      (gen_random_uuid(), 'customer', 'Cust Omer', 'cust@example.com', '+919876543202', '9876543202', 'IN')`);
    const imp = (await paste('Name\tEmail\tMobile\nFresh Lead\told@example.com\t9876543301\nFresh Cust\tcust@example.com\t9876543302\nPlain New\tnew2@example.com\t9876543303\n', { leadSource: 'GD-Personal-DB' })).json();
    await ctx.app.inject({ method: 'PUT', url: `/v1/imports/${imp.id}/mapping`, headers: H, payload: { mapping: { Name: 'name', Email: 'email', Mobile: 'phone' }, options: imp.options, constants: imp.constants } });
    const check = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/check`, headers: H });
    await runJob(ctx.app, QUEUES.contactsImportCheck, { jobId: check.json().jobId, importId: imp.id, actor });
    const checked = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}`, headers: H })).json();
    expect(checked.checkCounts).toMatchObject({ read: 3, insert: 2, update: 1, replacesOlder: 1, customerNumberAdded: 1 });
    const staged = (await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}/staged`, headers: H })).json().data as { name: string; outcome: string; email: string | null; reason: string | null }[];
    expect(staged.find((r) => r.name === 'Fresh Lead')).toMatchObject({ outcome: 'insert', email: 'old@example.com', reason: expect.stringContaining('deleted') });
    // The customer row carries only the number, so the customer's own name and fields are untouched.
    expect(staged.find((r) => r.outcome === 'update')).toMatchObject({ name: null, reason: expect.stringContaining('customer') });

    const apply = await ctx.app.inject({ method: 'POST', url: `/v1/imports/${imp.id}/apply`, headers: H });
    expect(apply.statusCode, apply.body).toBe(202);
    await runJob(ctx.app, QUEUES.contactsImport, { jobId: apply.json().jobId, importId: imp.id, actor });
    const rows = await q<{ name: string; email: string | null; phone_e164: string | null; whatsapp_e164: string | null; lifecycle: string; deleted: boolean }>(ctx.app,
      `select name, email, phone_e164, whatsapp_e164, lifecycle, deleted_at is not null as deleted from contacts where email in ('old@example.com', 'cust@example.com', 'new2@example.com') or phone_e164 in ('+919876543301', '+919876543302', '+919876543303') order by name`);
    expect(rows).toEqual([
      { name: 'Cust Omer', email: 'cust@example.com', phone_e164: '+919876543202', whatsapp_e164: '+919876543302', lifecycle: 'customer', deleted: false },
      { name: 'Fresh Lead', email: 'old@example.com', phone_e164: '+919876543301', whatsapp_e164: null, lifecycle: 'lead', deleted: false },
      { name: 'Old Lead', email: 'old@example.com', phone_e164: '+919876543201', whatsapp_e164: null, lifecycle: 'lead', deleted: true },
      { name: 'Plain New', email: 'new2@example.com', phone_e164: '+919876543303', whatsapp_e164: null, lifecycle: 'lead', deleted: false },
    ]);
    const ev = await q<{ n: number }>(ctx.app, `select count(*)::int as n from domain_events where type = 'contact.deleted' and payload->>'reason' = 'replaced_by_fresh_paste'`);
    expect(ev[0]!.n).toBe(1);
  });

  it('a pasted list can be cancelled before anything is imported', async () => {
    const imp = (await paste('Name\tMobile\nA\t9876543210\n')).json();
    const c = await ctx.app.inject({ method: 'POST', url: `/v1/data-import/imports/${imp.id}/cancel`, headers: H });
    expect(c.statusCode, c.body).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/imports/${imp.id}`, headers: H })).json().status).toBe('cancelled');
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/data-import/imports/${imp.id}/cancel`, headers: H })).statusCode).toBe(409);
  });

  it('reads CSV as well as tab-separated text, finds the header under a title, and refuses nothing to clean', async () => {
    const csv = await paste('My leads for March\nFull Name,Mobile Number\n"Kumar, Ravi",9876543299\n');
    expect(csv.statusCode, csv.body).toBe(201);
    expect(csv.json()).toMatchObject({ headers: ['__sheet_row', 'Full Name', 'Mobile Number'], rowCountEstimate: 1, sampleRows: [{ __sheet_row: '3', 'Full Name': 'Kumar, Ravi', 'Mobile Number': '9876543299' }] });
    expect((await paste('Name\tMobile\n')).statusCode).toBe(400);
    expect((await paste('Name\tMobile\nA\t9876543210', {}, bearer(t.agent))).statusCode).toBe(403);
  });
});
