import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL, SHEETS_API } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { sheetDateTime, wabaNumber } from '../src/modules/sheet-sync/senders.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

/** The two tabs as the Oct sheet holds them: the setup sheet's header on row 1, WABA Using's on row 2 under totals. */
/** Times relative to now: a sheet serial in India time, and the dd/mm/yyyy text the sheet shows. */
const serialAt = (ms: number) => String((ms + 330 * 60_000) / 86_400_000 + 25_569);
const textAt = (ms: number) => { const d = new Date(ms + 330 * 60_000); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00`; };
const HOUR = 3_600_000;
const T1 = Math.floor((Date.now() - HOUR) / 60_000) * 60_000, T2 = Math.floor((Date.now() + 2 * HOUR) / 60_000) * 60_000, T3 = Math.floor((Date.now() - 50 * HOUR) / 60_000) * 60_000;
const SETUP = [
  ['S.No', 'Campaign Date and Time', 'Current TimeStamp', 'Campaign Name', 'x', 'y', 'Campaign Batch ID', 'Total', 'WABA Number', 'Channel ID', 'Template Name', 'h', 't1', 't2', 't3', 'Campaign Response', 'dup', 'Campaign ID', 'e', 'Campaign Update', 'Trigger', 'Campaign Status'],
  ['1', serialAt(T1), '', 'Webinar 11 AM', '', '', 'Batch-1-B1-B10-03-10-2026-AOEWEB', '', '919810000001', '', 'aoe_t8', '', '', '', '', 'Campaign Created', '', 'wt-1', '', 'false', 'false', 'Sent'],
  ['2', textAt(T2), '', 'Webinar 7 PM', '', '', 'Batch-2-B1-B10-03-10-2026-AOEWEB', '', '91 98100 00002', '', 'aoe_t9', '', '', '', '', 'Campaign Created', '', '', '', 'false', 'false', ''],
  ['3', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ['4', serialAt(T3), '', 'Two days ago', '', '', 'Batch-9-OLD', '', '919810000001', '', 'aoe_old', '', '', '', '', '', '', 'wt-old', '', '', '', 'Sent'],
  // A US and a South African WABA number: senders, not Indian leads, so they must be kept (3 Oct: 9 such batches were dropped).
  ['5', serialAt(T1), '', 'US sender', '', '', 'Batch-7-B1-B10-03-10-2026-AOEWEB', '', '15557101623', '', 'aoe_t8', '', '', '', '', '', '', 'wt-7', '', '', '', 'Sent'],
  ['6', serialAt(T1), '', 'SA sender', '', '', 'Batch-19-B11-B20-03-10-2026-AOEWEB', '', '27629706460', '', 'aoe_t8', '', '', '', '', '', '', 'wt-19', '', '', '', 'Sent'],
  // Half filled: reported, not dropped silently.
  ['7', serialAt(T1), '', '', '', '', 'Batch-99-B91-B100-03-10-2026-AOEWEB', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
];
let using: string[][] = [];

describe('sheet dates in a cell', () => {
  it('reads a sheet serial number and dd/mm/yyyy text, both as India time', () => {
    expect(sheetDateTime('46297.3125')?.toISOString()).toBe('2026-10-02T02:00:00.000Z'); // 2 Oct 07:30 IST
    expect(sheetDateTime('03/10/2026 19:00:00')?.toISOString()).toBe('2026-10-03T13:30:00.000Z');
    expect(sheetDateTime('03-10-2026 7:00 pm')?.toISOString()).toBe('2026-10-03T13:30:00.000Z');
    expect(sheetDateTime('')).toBeNull();
    expect(sheetDateTime('soon')).toBeNull();
  });
  it('reads a WABA number from any country', () => {
    expect(wabaNumber('919810000001')).toBe('+919810000001');
    expect(wabaNumber('98100 00001')).toBe('+919810000001');
    expect(wabaNumber('15557101623')).toBe('+15557101623');
    expect(wabaNumber('+27 62 970 6460')).toBe('+27629706460');
    expect(wabaNumber('12')).toBeNull();
  });
});

describe('sheet sync: WABA senders and their rating', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    using = [['46236', '', '', '', '', '', 'Total'], ['=SUM', 'Number', 'BM NAME', 'Count', 'Limit', 'Amount', '', 'Duplicate', 'WABA Status'], ['3', '919810000001', 'BM', '', '10K', '', '', '', 'GREEN'], ['3', '919810000002', 'BM', '', '1K', '', '', '', 'YELLOW'], ['3', '15557101623', 'BM', '', '2K', '', '', '', 'GREEN']];
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct', privateKey } });
    const put = await ctx.app.inject({ method: 'PUT', url: '/v1/sheet-sync/sources', headers: bearer(admin), payload: { sources: [
      { id: 'senders', kind: 'senders', label: 'Batch Data - Oct 2026', spreadsheetId: 'oct-sheet-1', tab: 'Setup WA.Team Campaigns' },
    ] } });
    expect(put.statusCode, put.body).toBe(200);
    await q(ctx.app, `insert into whatsapp_connections (id, name, provider, phone_number_id, access_token_enc, display_phone, quality_rating)
      values (gen_random_uuid(), '919810000001-WABA', 'wateam', 'pn-1', '\\x00', '+91 98100 00001', 'GREEN')`);
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600 });
      const url = decodeURIComponent(req.url);
      if (url.includes("'Setup WA.Team Campaigns'")) return json(200, { values: SETUP });
      if (url.includes("'WABA Using'")) return json(200, { values: using });
      return json(404, {});
    });
  });

  const sync = async () => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/sheet-sync/run', headers: bearer(admin), payload: { sourceId: 'senders' } });
    expect(r.statusCode, r.body).toBe(202);
    await runJob(ctx.app, QUEUES.sheetSync, { jobId: r.json().jobId, sourceIds: ['senders'] });
    return (await q<{ status: string; result: Record<string, Record<string, unknown>> }>(ctx.app, 'select status, result from jobs where id = $1', [r.json().jobId]))[0]!;
  };

  it('records each batch with its WABA number and the rating when it was synced, and keeps that rating', async () => {
    const first = await sync();
    expect(first.status).toBe('succeeded');
    expect(first.result['senders']).toMatchObject({ batches: 5, wabaNumbers: 4, matchedSenders: 2, ratingsCaptured: 3, noRating: 1, tooLateForRating: 1, skippedRows: 1 });
    expect(first.result['senders']!['skipped']).toEqual(['row 8: WABA Number "" is not a phone number']);

    // Later the rating drops; the record keeps what it was when the batch went out.
    using[2]![8] = 'RED';
    await sync();
    const day = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
    const log = await ctx.app.inject({ method: 'GET', url: `/v1/sender-log?from=${day(T3)}&to=${day(T2)}`, headers: bearer(admin) });
    expect(log.statusCode, log.body).toBe(200);
    const rows = log.json().rows as { batchId: string; wabaNumber: string; connectionName: string | null; templateName: string; externalCampaignId: string | null; campaignStatus: string | null; qualityRating: string | null; messagingLimit: string | null; crmQualityRating: string | null; campaignAt: string }[];
    const byBatch = new Map(rows.map((r) => [r.batchId, r]));
    expect([...byBatch.keys()].sort()).toEqual(['Batch-1-B1-B10-03-10-2026-AOEWEB', 'Batch-19-B11-B20-03-10-2026-AOEWEB', 'Batch-2-B1-B10-03-10-2026-AOEWEB', 'Batch-7-B1-B10-03-10-2026-AOEWEB', 'Batch-9-OLD']);
    expect(byBatch.get('Batch-7-B1-B10-03-10-2026-AOEWEB')).toMatchObject({ wabaNumber: '+15557101623', qualityRating: 'GREEN', messagingLimit: '2K' });
    expect(byBatch.get('Batch-19-B11-B20-03-10-2026-AOEWEB')).toMatchObject({ wabaNumber: '+27629706460', qualityRating: null });
    const one = byBatch.get('Batch-1-B1-B10-03-10-2026-AOEWEB')!, two = byBatch.get('Batch-2-B1-B10-03-10-2026-AOEWEB')!, old = byBatch.get('Batch-9-OLD')!;
    expect([one.wabaNumber, one.connectionName, one.templateName, one.externalCampaignId, one.qualityRating, one.crmQualityRating, one.campaignAt])
      .toEqual(['+919810000001', '919810000001-WABA', 'aoe_t8', 'wt-1', 'GREEN', 'GREEN', new Date(T1).toISOString()]);
    expect([two.wabaNumber, two.connectionName, two.templateName, two.externalCampaignId, two.qualityRating, two.crmQualityRating, two.campaignAt])
      .toEqual(['+919810000002', null, 'aoe_t9', null, 'YELLOW', null, new Date(T2).toISOString()]);
    // Two days late: the batch is recorded, but today's rating would say nothing about that send.
    expect([old.qualityRating, old.crmQualityRating]).toEqual([null, null]);
    expect((await q<{ n: number }>(ctx.app, 'select count(*)::int as n from campaign_sender_log')).at(0)!.n).toBe(5);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/sender-log?from=2026-01-01&to=2026-12-31', headers: bearer(admin) })).statusCode).toBe(400);
  });

  it('captures the Limit, and links each person to the number whose message reached them', async () => {
    await sync();
    using[2]![4] = '100K';
    await sync();
    const person = (await q<{ id: string }>(ctx.app, `insert into contacts (id, lifecycle, name, phone_e164, phone_national, phone_country) values (gen_random_uuid(), 'lead', 'Asha', '+919876500001', '9876500001', 'IN') returning id`))[0]!.id;
    // The CRM's batch name differs from wa.team's: the link comes from the delivered message, not the batch id.
    await q(ctx.app, `insert into contact_campaign_usage (contact_id, kind, batch_label, used_at) values ($1, 'whatsapp_export', 'Batch-1-03-10-2026', $2)`, [person, new Date(T1 - 2 * HOUR)]);
    await q(ctx.app, `update contacts set last_wa_export_at = $2, wa_batch_label = 'Batch-1-03-10-2026', wa_export_count = 1 where id = $1`, [person, new Date(T1 - 2 * HOUR)]);
    const conn = (await q<{ id: string }>(ctx.app, `select id from whatsapp_connections where name = '919810000001-WABA'`))[0]!.id;
    await q(ctx.app, `insert into external_messages (wamid, contact_id, phone_e164, connection_id, phone_number_id, status, sent_at, delivered_at, last_event_at)
      values ('wamid.T1', $1, '+919876500001', $2, 'pn-1', 'delivered', $3, $3, $3)`, [person, conn, new Date(T1)]);

    const day = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
    const log = (await ctx.app.inject({ method: 'GET', url: `/v1/sender-log?from=${day(T1)}&to=${day(T1)}`, headers: bearer(admin) })).json().rows as { batchId: string; messagingLimit: string | null; numberMessages: number; numberDelivered: number; numberRead: number }[];
    expect(log.find((r) => r.batchId === 'Batch-1-B1-B10-03-10-2026-AOEWEB')).toMatchObject({ messagingLimit: '10K', numberMessages: 1, numberDelivered: 1, numberRead: 0 });

    const usage = await ctx.app.inject({ method: 'GET', url: `/v1/contacts/${person}/campaign-usage`, headers: bearer(admin) });
    expect(usage.statusCode, usage.body).toBe(200);
    expect(usage.json().rows[0]).toMatchObject({ batchLabel: 'Batch-1-03-10-2026', wabaNumber: '+919810000001', wabaQualityRating: 'GREEN', wabaMessagingLimit: '10K' });

    const look = await ctx.app.inject({ method: 'POST', url: '/v1/contacts/usage/lookup', headers: bearer(admin), payload: { phones: ['98765 00001'] } });
    expect(look.statusCode, look.body).toBe(200);
    expect(look.json().rows[0]).toMatchObject({ status: 'ok', lastWabaNumber: '+919810000001' });
  });

  it('says so when the setup tab has no batch or WABA column', async () => {
    SETUP[0]![6] = 'Batch';
    try {
      const r = await sync().catch(() => null);
      const job = (await q<{ status: string; error: string }>(ctx.app, `select status, error from jobs where type = 'sheets.sync' order by created_at desc limit 1`))[0]!;
      expect(r === null || job.status === 'failed').toBe(true);
      expect(job.error).toContain('Campaign Batch ID');
    } finally { SETUP[0]![6] = 'Campaign Batch ID'; }
  });
});
