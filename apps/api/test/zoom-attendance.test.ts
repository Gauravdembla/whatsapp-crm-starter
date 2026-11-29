import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { phone, q, runJob, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { parseWebinarTab, zoomPacing } from '../src/modules/zoom-attendance/sync.js';

zoomPacing.gapMs = 0;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SUMMARY = ['Webinar Date', 'Id', 'Topic', 'Host Name', 'Host Email', 'Duration (Minutes)', '#Registrants', '#Presents', '#Absentees'];
const HEADER = ['Name', 'Email', 'Phone Number', 'Status', 'Attendance Status', 'Duration (minutes)', 'Time Spend(%)', 'Category', 'WA Sent Date', 'WA Sent Status', 'Mail Sent Date', 'Mail Sent Status',
  'Webhook Sent Date', 'Webhook Sent Status', 'Lead Source', 'Registration Status', 'webinar tag', 'utm source', 'utm medium', 'utm campaign', 'utm term', 'utm content', 'match timestamp', 'match source'];
const row = (name: string, email: string, ph: string, present: boolean, minutes: string, source: string, paid = '', campaign = '') =>
  [name, email, ph, 'approved', present ? 'Present' : 'Absent', minutes, '', 'A', '', '', '', '', '', '', source, paid, '03October2026-11:00-AOE', '', '', campaign, '', '', '', ''];

describe('zoom webinar tab', () => {
  it('reads the summary only when it is this webinar\'s, and every registrant row as written', () => {
    const tab = [SUMMARY, ['03-10-2026', '85336395759', 'AOE 3rd Oct', 'AOE', 'x@y.z', '142', '3', '2', '1'], [], [], [], HEADER,
      row('Kaveri  M. S', 'Kaveri@Mail.com', '919810000000', true, '119', 'WABA-918340180131'), row('', '', '', false, '', ''), row('Ravi', '', '98100 00001', false, '0', 'Google')];
    const p = parseWebinarTab(tab, '85336395759');
    expect(p.summary).toMatchObject({ topic: 'AOE 3rd Oct', durationMinutes: 142, registrants: 3, presents: 2 });
    expect(p.attendees).toHaveLength(2);
    expect(p.attendees[0]).toMatchObject({ rowNumber: 7, name: 'Kaveri  M. S', email: 'Kaveri@Mail.com', phoneRaw: '919810000000', phoneE164: '+919810000000', present: true, minutes: 119, leadSource: 'WABA-918340180131' });
    expect(p.attendees[1]).toMatchObject({ rowNumber: 9, phoneRaw: '98100 00001', phoneE164: '+919810000001', present: false });
    // A stale summary row (another webinar's Id) is replaced by counts from the rows.
    expect(parseWebinarTab(tab, '111').summary).toMatchObject({ topic: null, registrants: 2, presents: 1 });
  });
});

describe('zoom attendance sync', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  let reads: string[] = [];
  let rowCount = 9;
  let extra: string[][] = [];
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'x', privateKey } });
    await seedContacts(ctx.app, 3);
    await q(ctx.app, `update contacts set email = 'priya@mail.com' where phone_e164 = $1`, [phone(1)]);
    reads = []; rowCount = 9; extra = [];
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      const url = decodeURIComponent(req.url);
      if (url.includes('fields=sheets')) return json(200, { sheets: [
        { properties: { sheetId: 1, title: 'WA', gridProperties: { rowCount: 6 } } },
        { properties: { sheetId: 2, title: 'Fetch Logs', gridProperties: { rowCount: 205 } } },
        { properties: { sheetId: 10, title: 'W-03/10/26-Sat-(85336395759)', gridProperties: { rowCount } } },
        { properties: { sheetId: 11, title: 'W-02/10/26-Fri-(83955990406)', gridProperties: { rowCount: 6 } } },
      ] });
      reads.push(url.split('/values/')[1]?.split('!')[0] ?? url);
      if (url.includes("'W-03/10/26")) return json(200, { values: [SUMMARY, ['03-10-2026', '85336395759', 'AOE 3rd Oct', 'AOE', 'x@y.z', '142', '3', '2', '1'], [], [], [], HEADER,
        row('Lead Zero', 'zero@mail.com', phone(0).slice(1), true, '119', 'WABA-918340180131', 'Paid', 'UCM | Leads'),
        row('Priya', 'Priya@Mail.com ', '', true, '45', 'Facebook-Lovable', '', 'UCM | Leads'),
        row('Stranger', 's@mail.com', '9999999999', false, '0', 'Facebook-Lovable'), ...extra] });
      if (url.includes("'W-02/10/26")) return json(200, { values: [SUMMARY, ['02-10-2026', '83955990406', 'AOE 2nd Oct', '', '', '0', '0', '0', '0'], [], [], [], HEADER] });
      return json(404, {});
    });
  });

  it('imports new webinar tabs once, never reads other tabs, and re-reads only a tab that changed size', async () => {
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    expect(reads.sort()).toEqual(["'W-02/10/26-Fri-(83955990406)'", "'W-03/10/26-Sat-(85336395759)'"]);
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(admin) })).json();
    expect(list.lastRun).toMatchObject({ ok: true, tabs: 2, imported: 2, unchanged: 0 });
    const oct3 = list.data.find((w: { zoomId: string }) => w.zoomId === '85336395759');
    expect(oct3).toMatchObject({ webinarDate: '2026-10-03', status: 'synced', registered: 3, present: 2, showUpPercent: 66.7, avgMinutes: 82, watched60: 1, paid: 1, matched: 2 });
    expect(list.data.find((w: { zoomId: string }) => w.zoomId === '83955990406')).toMatchObject({ status: 'empty', registered: 0 });
    // Matched by mobile, then by email (as written in the sheet: "Priya@Mail.com ").
    const matched = await q<{ name: string; ok: boolean }>(ctx.app, `select a.name, a.contact_id is not null as ok from zoom_attendance a order by row_number`);
    expect(matched).toEqual([{ name: 'Lead Zero', ok: true }, { name: 'Priya', ok: true }, { name: 'Stranger', ok: false }]);

    // Nothing new: only the tab list is read.
    reads = [];
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    expect(reads).toEqual([]);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(admin) })).json().lastRun).toMatchObject({ imported: 0, unchanged: 2 });

    // Late rows added to 3 Oct: that tab alone is read again and its rows replaced.
    rowCount = 10; extra = [row('Late', 'late@mail.com', '9885900435', true, '30', 'Google')];
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    expect(reads).toEqual(["'W-03/10/26-Sat-(85336395759)'"]);
    const detail = (await ctx.app.inject({ method: 'GET', url: `/v1/zoom/webinars/${oct3.id}`, headers: bearer(admin) })).json();
    expect(detail.webinar).toMatchObject({ registered: 4, present: 3 });
    expect(detail.byLeadSource).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'Facebook-Lovable', registered: 2, present: 1, showUpPercent: 50 }),
      expect.objectContaining({ value: 'WABA-918340180131', registered: 1, paid: 1 }),
    ]));
    expect(detail.byCampaign).toEqual(expect.arrayContaining([expect.objectContaining({ value: 'UCM | Leads', registered: 2, present: 2 }), expect.objectContaining({ value: '(none)', registered: 2 })]));
  });

  it('stops at Google\'s read limit without marking the tab failed, and goes on at the next check', async () => {
    restoreFetch();
    let limited = true;
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      const url = decodeURIComponent(req.url);
      if (url.includes('fields=sheets')) return json(200, { sheets: [{ properties: { sheetId: 10, title: 'W-03/10/26-Sat-(85336395759)', gridProperties: { rowCount: 6 } } }] });
      if (limited) return json(429, { error: { message: "Quota exceeded for quota metric 'Read requests'" } });
      return json(200, { values: [SUMMARY, ['03-10-2026', '85336395759', 'AOE', '', '', '1', '0', '0', '0'], [], [], [], HEADER] });
    });
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    let list = (await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(admin) })).json();
    expect(list.lastRun).toMatchObject({ ok: true, imported: 0, failed: 0, left: 1 });
    expect(list.lastRun.errors[0]).toContain('read limit');
    expect(list.data).toHaveLength(0);
    limited = false;
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    list = (await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(admin) })).json();
    expect(list.lastRun).toMatchObject({ imported: 1, left: 0 });
  });

  it('keeps a failed tab visible and tries it again next time; agents cannot see attendance', async () => {
    restoreFetch();
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      if (decodeURIComponent(req.url).includes('fields=sheets')) return json(200, { sheets: [{ properties: { sheetId: 10, title: 'W-03/10/26-Sat-(85336395759)', gridProperties: { rowCount: 9 } } }] });
      return json(503, { error: { message: 'busy' } });
    });
    await runJob(ctx.app, QUEUES.zoomAttendanceSync, {});
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(admin) })).json();
    expect(list.lastRun).toMatchObject({ ok: false, failed: 1 });
    expect(list.lastRun.errors[0]).toContain('503');
    expect(list.data[0]).toMatchObject({ status: 'failed' });
    const sync = await ctx.app.inject({ method: 'POST', url: '/v1/zoom/sync', headers: bearer(admin) });
    expect(sync.statusCode).toBe(202);
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/zoom/webinars', headers: bearer(agent) })).statusCode).toBe(403);
  });
});
