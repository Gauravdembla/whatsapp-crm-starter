import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { phone, q, runJob, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { parseWhen, tabDate } from '../src/modules/sheet-sync/import.js';
import { sheetSyncService } from '../src/modules/sheet-sync/service.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const TABS = ['Main Templates', '02-10-2026', '02/10/2026 11:00', '02-10-2026 - 07 PM', 'Unsubscribers', '01-10-2026'];
/** Each dated tab holds one different person, so a test can see exactly which tabs were read. */
const PERSON: Record<string, number> = { '02-10-2026': 0, '02/10/2026 11:00': 1, '02-10-2026 - 07 PM': 2, '01-10-2026': 3 };

describe('tab names with a date and a time', () => {
  it('reads the day, the time in India, and the older word suffix', () => {
    const iso = (n: string) => tabDate(n)?.toISOString() ?? null;
    expect(iso('02-10-2026')).toBe('2026-10-02T04:00:00.000Z'); // 09:30 IST, as before
    expect(iso('02/10/2026')).toBe('2026-10-02T04:00:00.000Z');
    expect(iso('02/10/2026 11:00')).toBe('2026-10-02T05:30:00.000Z');
    expect(iso('02-10-2026 - 11 AM')).toBe('2026-10-02T05:30:00.000Z');
    expect(iso('02-10-2026 - 07 PM')).toBe('2026-10-02T13:30:00.000Z');
    expect(iso('02-10-2026 7:30pm')).toBe('2026-10-02T14:00:00.000Z');
    expect(iso('02/10/2026 19:00')).toBe('2026-10-02T13:30:00.000Z');
    expect(iso('02-10-2026 12 AM')).toBe('2026-10-01T18:30:00.000Z');
    expect(iso('26-09-2026-Eve')).toBe('2026-09-26T12:00:00.000Z');
    expect(iso('26-09-2026-Mor')).toBe('2026-09-26T04:00:00.000Z');
    for (const bad of ['31-02-2026', '02-13-2026', '02-10-2026 25:00', '02-10-2026 13 PM', 'Unsubscribers', '02-10-26', '02-10-2026 #2']) expect(iso(bad), bad).toBeNull();
  });
});

describe('payment times are India time', () => {
  it('reads "13-October-2026 23:15:16" as 23:15 IST, not UTC (14 Oct 2026: 7,034 payments were 5½ hours late, 2,262 on the wrong day)', () => {
    expect(parseWhen('13-October-2026 23:15:16')).toBe('2026-10-13T17:45:16.000Z');
    expect(parseWhen('5-Oct-2026 09:05')).toBe('2026-10-05T03:35:00.000Z');
    expect(parseWhen('12/01/2025 16:42:00')).toBe('2025-12-01T11:12:00.000Z');
    expect(parseWhen('13-10-2026 4:30 PM')).toBe('2026-10-13T11:00:00.000Z');
    // The 2024 rows: two-digit year, no space before AM. Before this they fell through to a runtime parse that failed and got the sync time.
    expect(parseWhen('08/19/24 10:59AM')).toBe('2024-08-19T05:29:00.000Z');
    expect(parseWhen('08/18/24 03:57PM')).toBe('2024-08-18T10:27:00.000Z');
    expect(parseWhen('')).toBeNull();
    // The other shapes the payments sheet has used over the years, all India time.
    expect(parseWhen('2022-06-28 11:05:48')).toBe('2022-06-28T05:35:48.000Z');
    expect(parseWhen('April 01 2024 14:55:34')).toBe('2024-04-01T09:25:34.000Z');
    expect(parseWhen('Dec 2, 2023 18:31:46')).toBe('2023-12-02T13:01:46.000Z');
    expect(parseWhen('2026-10-13T23:15:16+05:30')).toBe('2026-10-13T17:45:16.000Z');
    expect(parseWhen('13-Octember-2026 10:00:00')).toBeNull();
  });
});

describe('sheet sync: pick the dates, and each sheet on its own', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  const reads: string[] = [];
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    reads.length = 0;
    admin = await loginAs(ctx.app, 'admin');
    await seedContacts(ctx.app, 4);
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct', privateKey } });
    const put = await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/sources', headers: bearer(admin), payload: { sources: [
      { id: 'batch-oct', kind: 'history', label: 'Batch Data - Oct 2026', spreadsheetId: 'oct-sheet-1' },
      { id: 'unsubscribers', kind: 'suppressions', label: 'Unsubs', spreadsheetId: 'march-sheet', tab: 'Unsubscribers' },
    ] } });
    expect(put.statusCode, put.body).toBe(200);
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      if (req.url.startsWith(`${SHEETS_API}/oct-sheet-1?`)) return json(200, { spreadsheetId: 'oct-sheet-1', sheets: TABS.map((title) => ({ properties: { title, gridProperties: { rowCount: 10 } } })) });
      const m = /\/values\/'([^']+)'/.exec(decodeURIComponent(req.url));
      if (m && PERSON[m[1]!] !== undefined) {
        reads.push(m[1]!);
        return json(200, { values: [['Campaign Batch ID', 'Full Name', 'MobileNumber'], ['', 'Someone', phone(PERSON[m[1]!]!).slice(1)]] });
      }
      return json(404, {});
    });
  });

  const sync = (payload: Record<string, unknown>) => ctx.app.inject({ method: 'POST', url: '/v1/sheet-sync/run', headers: bearer(admin), payload });

  it('syncs payments, unsubscribers and WABA senders by itself every hour, never the dates sheets (13 Oct 2026)', async () => {
    const configured = await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/sources', headers: bearer(admin), payload: { sources: [
      { id: 'batch-oct', kind: 'history', label: 'Batch Data - Oct 2026', spreadsheetId: 'oct-sheet-1' },
      { id: 'unsubscribers', kind: 'suppressions', label: 'Unsubs', spreadsheetId: 'march-sheet', tab: 'Unsubscribers' },
      { id: 'payments', kind: 'payments', label: 'Payments', spreadsheetId: 'payments-sheet-1', tab: 'Sheet1' },
      { id: 'senders', kind: 'senders', label: 'WABA senders', spreadsheetId: 'oct-sheet-1', tab: 'Setup WA.Team Campaigns' },
    ] } });
    expect(configured.statusCode, configured.body).toBe(200);
    const svc = sheetSyncService(ctx.app);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/sheet-sync/auto', headers: bearer(admin) })).json()).toEqual({ enabled: true, everyMinutes: 60, kinds: ['payments', 'suppressions', 'senders'], lastRun: null });
    const first = await svc.runAuto();
    expect(first).toMatchObject({ queued: ['Unsubs', 'Payments', 'WABA senders'], skipped: [], error: null });
    const queued = await q<{ params: { sourceIds: string[] } }>(ctx.app, `select params from jobs where type = 'sheets.sync' order by created_at`);
    expect(queued.map((j) => j.params.sourceIds)).toEqual([['unsubscribers'], ['payments'], ['senders']]);
    // An hour later with those still queued: left alone, and the card can see why.
    expect(await svc.runAuto()).toMatchObject({ queued: [], skipped: ['Unsubs', 'Payments', 'WABA senders'] });
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/sheet-sync/auto', headers: bearer(admin) })).json().lastRun).toMatchObject({ skipped: ['Unsubs', 'Payments', 'WABA senders'] });
    // Switched off: nothing runs; managers cannot switch it.
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/auto', headers: bearer(admin), payload: { enabled: false } })).json().enabled).toBe(false);
    expect(await svc.runAuto()).toBeNull();
    const manager = await loginAs(ctx.app, 'manager');
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/auto', headers: bearer(manager), payload: { enabled: true } })).statusCode).toBe(403);
  });
  const tabs = async () => (await ctx.app.inject({ method: 'GET', url: '/v1/sheet-sync/sources/batch-oct/tabs', headers: bearer(admin) })).json().tabs as { name: string; sentAt: string; syncedAt: string | null }[];

  it('lists the date tabs newest first with their send time, then syncs only the ticked ones', async () => {
    const before = await tabs();
    expect(before.map((t) => [t.name, t.sentAt, t.syncedAt])).toEqual([
      ['02-10-2026 - 07 PM', '2026-10-02T13:30:00.000Z', null],
      ['02/10/2026 11:00', '2026-10-02T05:30:00.000Z', null],
      ['02-10-2026', '2026-10-02T04:00:00.000Z', null],
      ['01-10-2026', '2026-10-01T04:00:00.000Z', null],
    ]);

    const r = await sync({ sourceId: 'batch-oct', tabs: ['02/10/2026 11:00', '02-10-2026 - 07 PM'] });
    expect(r.statusCode, r.body).toBe(202);
    await runJob(ctx.app, QUEUES.sheetSync, { jobId: r.json().jobId, sourceIds: ['batch-oct'], tabs: ['02/10/2026 11:00', '02-10-2026 - 07 PM'] });
    expect(reads.sort()).toEqual(['02-10-2026 - 07 PM', '02/10/2026 11:00']);

    // Each person is stamped at their own webinar's time, labelled with the tab's name.
    const usage = await q<{ phone_e164: string; batch_label: string; used_at: Date }>(ctx.app,
      `select c.phone_e164, u.batch_label, u.used_at from contact_campaign_usage u join contacts c on c.id = u.contact_id order by u.used_at`);
    expect(usage.map((u) => [u.phone_e164, u.batch_label, new Date(u.used_at).toISOString()])).toEqual([
      [phone(1), '02/10/2026 11:00', '2026-10-02T05:30:00.000Z'],
      [phone(2), '02-10-2026 - 07 PM', '2026-10-02T13:30:00.000Z'],
    ]);
    const after = await tabs();
    expect(after.filter((t) => t.syncedAt).map((t) => t.name)).toEqual(['02-10-2026 - 07 PM', '02/10/2026 11:00']);
    expect((await sync({ sourceId: 'batch-oct', tabs: ['Main Templates'] })).statusCode).toBe(400);
    expect((await sync({ sourceId: 'unsubscribers', tabs: ['02-10-2026'] })).statusCode).toBe(400);
  });

  it('refuses a second sync of the same sheet but lets another sheet sync meanwhile', async () => {
    expect((await sync({ sourceId: 'batch-oct', tabs: ['02-10-2026'] })).statusCode).toBe(202);
    const again = await sync({ sourceId: 'batch-oct' });
    expect(again.statusCode).toBe(409);
    expect(again.json().detail).toContain('Batch Data - Oct 2026');
    expect((await sync({ sourceId: 'unsubscribers' })).statusCode).toBe(202);
    expect((await sync({})).statusCode).toBe(409);
  });
});
