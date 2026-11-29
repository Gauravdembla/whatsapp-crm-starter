import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { createConnection, phone, q, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { parseTransition, parseWebinarStart, rowTime, windowFor } from '../src/modules/webinar-yes/check.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const HOUR = 3_600_000;
/** "04-October-2026 10:30:00" the way the Current Webinar tab writes it, for a moment given in ms. */
const sheetTime = (ms: number) => {
  const d = new Date(ms + 330 * 60_000); const p = (n: number) => String(n).padStart(2, '0');
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()];
  return `${p(d.getUTCDate())}-${month}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00`;
};

/** "5-Oct-26 11:00", Current Webinar's "Webinar Date and Time". */
const webinarStart = (ms: number) => {
  const d = new Date(ms + 330 * 60_000); const p = (n: number) => String(n).padStart(2, '0');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${d.getUTCDate()}-${mon}-${String(d.getUTCFullYear()).slice(2)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
/** Current Webinar as the sheet has it: a WhatsApp row (its tag moves 45 minutes after the start) and other rows. */
const currentTab = (waTag: string, startMs: number) => ({ valueRanges: [{ values: [
  ['Program CODE', 'Program Name', 'Webinar Date and Time', 'Webinar Tag', 'Transition Time'],
  ['Whatsapp', 'AOE', webinarStart(startMs), waTag, sheetTime(startMs - 0.5 * HOUR)],
  ['Facebook', 'AOE', webinarStart(startMs + 24 * HOUR), 'NEXT-DAY-TAG', sheetTime(startMs + 23.5 * HOUR)],
] }] });

/** "04-10-2026 00:28:08", the way Master Leads Data writes its Timestamp. */
const sheetTimeNumeric = (ms: number) => {
  const d = new Date(ms + 330 * 60_000); const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

describe('transition times and press windows', () => {
  it('reads the Current Webinar tab time as India time', () => {
    expect(parseTransition('04-October-2026 10:30:00')?.toISOString()).toBe('2026-10-04T05:00:00.000Z');
    expect(parseTransition('04/10/2026 10:30')?.toISOString()).toBe('2026-10-04T05:00:00.000Z');
    expect(parseTransition('soon')).toBeNull();
  });
  it('reads Master Leads Data timestamps, typed or as sheet serials', () => {
    expect(rowTime('04-10-2026 00:28:08')).toBe(Date.UTC(2026, 9, 3, 18, 58, 8));
    expect(rowTime('01/04/2024 00:03:22')).toBe(Date.UTC(2024, 2, 31, 18, 33, 22));
    expect(rowTime('45383.002337962964')).toBe(Date.UTC(2024, 2, 31, 18, 33, 22));
    expect(rowTime('')).toBeNull();
  });
  it('reads the webinar start and gives its tag the presses up to 45 minutes after it; sending stops at 40', () => {
    const start = parseWebinarStart('5-Oct-26 11:00')!;
    expect(start.toISOString()).toBe('2026-10-05T05:30:00.000Z');
    const w = windowFor('05October2026-11:00-AOE', start, null);
    expect([w.from.toISOString(), w.to.toISOString(), w.sendUntil.toISOString()]).toEqual(['2026-10-04T06:15:00.000Z', '2026-10-05T06:15:00.000Z', '2026-10-05T06:10:00.000Z']);
    // The next tag starts where the last one ended, even after a day with no webinar.
    const later = windowFor('07October2026-11:00-AOE', parseWebinarStart('7-Oct-26 11:00')!, { tag: '05October2026-11:00-AOE', from: w.from.toISOString(), to: w.to.toISOString() });
    expect(later.from.toISOString()).toBe('2026-10-05T06:15:00.000Z');
  });
});

describe('webinar yes check', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  const now = Date.now();
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'x', privateKey } });
    const people = await seedContacts(ctx.app, 4);
    await q(ctx.app, `update contacts set suppressed_at = now() where id = $1`, [people[2]!.id]);
    const sender = await createConnection(ctx.app, bearer(admin), 'WABA 2234');
    await q(ctx.app, `update whatsapp_connections set display_phone = '+91 82 3675 8419' where id = $1`, [sender.id]);
    const press = (i: number, text: string, hoursAgo: number) => q(ctx.app,
      `insert into inbound_messages (wamid, contact_id, connection_id, from_phone, type, text_body, received_at) values ($1, $2, $3, $4, 'button', $5, $6)`,
      [`w${i}-${hoursAgo}`, people[i]!.id, sender.id, phone(i), text, new Date(now - hoursAgo * HOUR)]);
    await press(0, "Yes, I'll attend", 2);        // in the sheet
    await press(1, "Yes, I'll attend", 3);        // missing
    await press(1, "Yes, I'll attend", 1);        // same person again: counted once
    await press(2, 'Yes, I Will Attend!', 4);     // missing, and unsubscribed: still registered
    await press(3, "No I'll Attend Next Time", 2); // not a yes
    await press(3, "Yes, I'll attend", 4);        // registered under yesterday's tag right after pressing: not missing
    await press(0, "Yes, I'll attend", 30);       // before the window
    fakeFetch(sheetAnswer);
  });
  const sheetAnswer = (req: { url: string }) => {
    if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
    const url = decodeURIComponent(req.url);
    // TODAY-TAG starts in 15 minutes: presses from 23 hours ago count for it, and sending is open.
    if (url.includes("'Current Webinar'")) return json(200, currentTab('TODAY-TAG', now + 0.25 * HOUR));
    // Row 1: phone 0 under today's tag (old row). Row 2: phone 1 under another tag, written a day ago.
    // Row 3: phone 3 under yesterday's tag, written after their press: the automation did register them.
    if (url.includes("'Master Leads Data'")) return json(200, { valueRanges: [
      { values: [[sheetTime(now - 48 * HOUR).replace(/-([A-Za-z]+)-/, '-09-')], [sheetTimeNumeric(now - 24 * HOUR)], [sheetTimeNumeric(now - 3 * HOUR)]] },
      { values: [[phone(0).slice(1)], [phone(1).slice(1)], [phone(3).slice(1)]] },
      { values: [['TODAY-TAG'], ['OTHER-TAG'], ['YESTERDAY-TAG']] },
    ] });
    return json(404, {});
  };

  it('lists who pressed yes but is not in Master Leads Data under the webinar tag', async () => {
    const run = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(run.statusCode, run.body).toBe(200);
    expect(run.json().lastRun).toMatchObject({ ok: true, tags: [{ tag: 'TODAY-TAG', pressed: 4, inSheet: 2, missing: 2 }] });

    const report = await ctx.app.inject({ method: 'GET', url: '/v1/webinar-yes?tag=TODAY-TAG', headers: bearer(admin) });
    expect(report.statusCode, report.body).toBe(200);
    const body = report.json();
    expect(body).toMatchObject({ mode: 'report', webhookSet: false, tag: 'TODAY-TAG', tags: [{ tag: 'TODAY-TAG', pressed: 4, inSheet: 2, missing: 2 }] });
    expect(body.rows.map((r: { mobile: string; status: string; unsubscribed: boolean }) => [r.mobile, r.status, r.unsubscribed])).toEqual([[phone(2), 'missing', true], [phone(1), 'missing', false]]);

    // A second run is idempotent; someone added to the sheet since is no longer missing.
    const again = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(again.json().lastRun.tags[0]).toMatchObject({ pressed: 4, missing: 2 });
    expect((await q<{ n: number }>(ctx.app, 'select count(*)::int as n from webinar_yes_checks')).at(0)!.n).toBe(4);
  });

  it('sends missing people to the webhook once each: a chosen row now, the rest when confirmed, failures kept with the reason', async () => {
    const HOOK = 'https://hooks.example.test/register';
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { webhookUrl: 'http://hooks.example.test/x' } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { webhookUrl: HOOK } })).statusCode).toBe(200);
    const hooked: Record<string, string>[] = [];
    let failPhone: string | null = phone(2).slice(1);
    restoreFetch();
    fakeFetch((req) => {
      if (req.url === HOOK) {
        const b = JSON.parse(req.body) as Record<string, string>;
        if (b.mobile === failPhone) return json(500, { error: 'busy' });
        hooked.push(b);
        return json(200, { status: 'success' });
      }
      return sheetAnswer(req);
    });
    // Report mode: the check finds them but sends nobody.
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) })).statusCode).toBe(200);
    expect(hooked).toHaveLength(0);
    // One chosen row goes now, even in report mode (the test row).
    const one = (await q<{ id: string }>(ctx.app, `select id from webinar_yes_checks where phone_e164 = $1`, [phone(1)]))[0]!.id;
    const sendNow = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/send', headers: bearer(admin), payload: { ids: [one] } });
    expect(sendNow.json()).toEqual({ sent: 1, failed: 0 });
    expect(hooked[0]).toMatchObject({ full_name: 'Lead 1', first_name: 'Lead', last_name: '1', email: 'lead1@aoe.test', mobile: phone(1).slice(1), waba_number: '918236758419', webinar_tag: 'TODAY-TAG' });
    expect(hooked[0]!.pressed_at).toBe(sheetTimeNumeric(now - 3 * HOUR)); // their first press, India time, as Master Leads Data writes it
    // Send mode: anyone still missing 5 minutes after pressing goes automatically; the sent one is not sent again.
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { mode: 'send' } })).statusCode).toBe(200);
    // Pressed 2 minutes ago: the sheet may still catch up, so not sent yet.
    await q(ctx.app, `insert into inbound_messages (wamid, from_phone, type, text_body, received_at) values ('fresh', $1, 'button', 'Yes, I''ll attend', now() - interval '2 minutes')`, [phone(9)]);
    const run = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(run.json().lastRun.delivery).toEqual({ sent: 0, failed: 1 });
    const failed = (await ctx.app.inject({ method: 'GET', url: '/v1/webinar-yes?tag=TODAY-TAG', headers: bearer(admin) })).json().rows as { mobile: string; status: string; lastError: string | null; attempts: number }[];
    expect(failed.find((r) => r.mobile === phone(2))).toMatchObject({ status: 'failed', attempts: 1, lastError: expect.stringContaining('HTTP 500') });
    expect(failed.find((r) => r.mobile === phone(1))).toMatchObject({ status: 'sent', attempts: 1 });
    expect(hooked.some((h) => h.mobile === phone(9).slice(1))).toBe(false);
    // Retried 5 minutes after the failure, once the webhook answers.
    failPhone = null;
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) })).json().lastRun.delivery).toEqual({ sent: 0, failed: 0 });
    await q(ctx.app, `update webinar_yes_checks set last_attempt_at = now() - interval '6 minutes', pressed_at = least(pressed_at, now() - interval '6 minutes') where phone_e164 <> $1`, [phone(9)]);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) })).json().lastRun.delivery).toEqual({ sent: 1, failed: 0 });
    expect(hooked.map((h) => h.mobile)).toEqual([phone(1).slice(1), phone(2).slice(1)]);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from webinar_yes_checks where phone_e164 = $1 and status = 'missing'`, [phone(9)]))[0]!.n).toBe(1);
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/send', headers: bearer(agent), payload: {} })).statusCode).toBe(403);
  });

  it('uses only the WhatsApp row of Current Webinar, files out-of-window rows as misfiled, and sends nothing after registration closes', async () => {
    const HOOK = 'https://hooks.example.test/register';
    const hooked: string[] = [];
    let start = now + 0.25 * HOUR;
    restoreFetch();
    fakeFetch((req) => {
      if (req.url === HOOK) { hooked.push(JSON.parse(req.body).mobile); return json(200, {}); }
      if (decodeURIComponent(req.url).includes("'Current Webinar'")) return json(200, currentTab('TODAY-TAG', start));
      return sheetAnswer(req);
    });
    await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { webhookUrl: HOOK } });
    // A row left under TODAY-TAG for a press 30 hours ago (before its window) is marked misfiled, not counted.
    await q(ctx.app, `insert into webinar_yes_checks (id, webinar_tag, phone_e164, button, pressed_at, status) values (gen_random_uuid(), 'TODAY-TAG', $1, 'Yes, I''ll attend', now() - interval '30 hours', 'missing')`, [phone(7)]);
    const run = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(run.json().lastRun.tags.map((t: { tag: string }) => t.tag)).toEqual(['TODAY-TAG']);
    expect((await q<{ status: string }>(ctx.app, `select status from webinar_yes_checks where phone_e164 = $1`, [phone(7)]))[0]!.status).toBe('misfiled');
    const report = (await ctx.app.inject({ method: 'GET', url: '/v1/webinar-yes?tag=TODAY-TAG', headers: bearer(admin) })).json();
    expect(report.rows.some((r: { mobile: string }) => r.mobile === phone(7))).toBe(false);
    expect(report.tags[0]).toMatchObject({ tag: 'TODAY-TAG', missing: 2 });

    // The webinar started 41 minutes ago: registration is closed, so turning sending on sends nobody.
    start = now - (41 / 60) * HOUR;
    await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { mode: 'send' } });
    const closed = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(closed.json().lastRun.delivery).toEqual({ sent: 0, failed: 0 });
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/send', headers: bearer(admin), payload: {} })).json()).toEqual({ sent: 0, failed: 0 });
    expect(hooked).toHaveLength(0);
  });

  it('refuses send mode without a webhook, and shows a failed check', async () => {
    const put = await ctx.app.inject({ method: 'PUT', url: '/v1/webinar-yes/settings', headers: bearer(admin), payload: { mode: 'send' } });
    expect(put.statusCode).toBe(400);
    restoreFetch();
    fakeFetch((req) => (req.url === GOOGLE_TOKEN_URL ? json(200, { access_token: 't', expires_in: 3600 }) : json(503, { error: { message: 'unavailable' } })));
    const run = await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(admin) });
    expect(run.statusCode).toBe(400);
    const report = (await ctx.app.inject({ method: 'GET', url: '/v1/webinar-yes', headers: bearer(admin) })).json();
    expect(report.lastRun).toMatchObject({ ok: false });
    expect(report.lastRun.error).toContain('503');
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webinar-yes/run', headers: bearer(agent) })).statusCode).toBe(403);
  });
});
