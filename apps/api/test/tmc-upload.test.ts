import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob, seedContacts } from './messaging-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { reserveRun, exportRunToSheet } from '../src/jobs/batch-reserve.js';
import { setSheetWriter } from '../src/modules/batches/sheets.js';
import { clearOldFromTmc, sendDateFrom, setTmcRetryDelays } from '../src/modules/tmc/upload.js';
import { istDateLabel } from '@aoe/shared';

const TMC = 'https://legacy.example.com/api/campaigndata/bulkcreate';
const TMC_DELETE = 'https://legacy.example.com/api/campaigndata/bulkdelete';

describe('rows to tmc campaign_data (14 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => {
    ctx = await makeApp();
    setSheetWriter({ appendRows: async (_id, _tab, rows) => ({ spreadsheetId: 'S', url: 'https://sheet', rows: rows.length }) });
    setTmcRetryDelays([1, 1, 1]);
  });
  afterAll(async () => { setSheetWriter(null); await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await seedContacts(ctx.app, 12);
    await q(ctx.app, `update contacts set name = 'Lead Person'`);
  });

  const daysFromToday = (n: number) => istDateLabel(new Date(Date.now() + n * 86_400_000));
  const makeRun = async (day = daysFromToday(0), count = 12) => {
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: bearer(admin), payload: { count, batchSize: 5, labelPrefix: 'T', labelSuffix: day, exportTarget: 'sheet', sheetTab: `${day} - 11 AM` } })).json();
    await reserveRun(ctx.app, run.id);
    const rows = await q<{ id: string; label: string }>(ctx.app, `select id, label from batches where run_id = $1 order by seq`, [run.id]);
    return { id: run.id as string, rows };
  };

  it('posts batch id, name and mobile in chunks, keeps each batch\'s result, and skips rows without a name', async () => {
    const { id, rows } = await makeRun();
    expect(rows).toHaveLength(3);
    await q(ctx.app, `update batch_members set name = null where batch_id = $1 and phone_e164 = (select min(phone_e164) from batch_members where batch_id = $1)`, [rows[0]!.id]);
    // Chunks below 50 rows are refused; the default 500 means one request per batch here.
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/tmc/settings', headers: bearer(admin), payload: { chunkSize: 2 } })).statusCode).toBe(400);
    const calls = fakeFetch((req) => {
      const body = JSON.parse(req.body) as { campaignid: string }[];
      return body[0]?.campaignid === rows[2]!.label ? json(500, { message: 'boom' }) : json(201, { ok: true });
    });
    // Only two batches first, as the run page's per-batch button does.
    const res = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${id}/tmc-upload`, headers: bearer(admin), payload: { batchIds: [rows[0]!.id, rows[1]!.id] } });
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json().batches).toBe(2);
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[0]!.id, rows[1]!.id], jobId: res.json().jobId });
    const sent = calls.filter((c) => c.url === TMC);
    expect(sent.every((c) => c.method === 'POST' && c.headers['content-type'] === 'application/json')).toBe(true);
    // Batch 1: 4 named rows (one had no name); batch 2: 5 rows.
    expect(sent.map((c) => (JSON.parse(c.body) as unknown[]).length).sort()).toEqual([4, 5]);
    const first = JSON.parse(sent[0]!.body) as { name: string; whatsappMobile: string; campaignid: string }[];
    expect(Object.keys(first[0]!).sort()).toEqual(['campaignid', 'name', 'whatsappMobile']);
    expect(first[0]).toMatchObject({ name: 'Lead Person', campaignid: rows[0]!.label });
    expect(first[0]!.whatsappMobile).toMatch(/^91\d{10}$/);
    const after = await q<{ label: string; tmc_rows: number; tmc_skipped: number; tmc_error: string | null; up: string | null }>(ctx.app, `select label, tmc_rows, tmc_skipped, tmc_error, tmc_uploaded_at::text as up from batches where run_id = $1 order by seq`, [id]);
    expect(after[0]).toMatchObject({ tmc_rows: 4, tmc_skipped: 1, tmc_error: null });
    expect(after[0]!.up).not.toBeNull();
    expect(after[1]).toMatchObject({ tmc_rows: 5, tmc_skipped: 0, tmc_error: null });
    expect(after[2]).toMatchObject({ tmc_rows: null, up: null });
    expect((await q<{ status: string }>(ctx.app, `select status from jobs where id = $1`, [res.json().jobId]))[0]!.status).toBe('succeeded');
    // The third batch is refused by tmc: its error is kept on the batch and the job says so.
    const all = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${id}/tmc-upload`, headers: bearer(admin), payload: {} });
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: null, jobId: all.json().jobId });
    const third = (await q<{ tmc_error: string | null; tmc_rows: number }>(ctx.app, `select tmc_error, tmc_rows from batches where id = $1`, [rows[2]!.id]))[0]!;
    expect(third.tmc_error).toContain('HTTP 500');
    expect(third.tmc_rows).toBe(0);
    expect((await q<{ status: string; error: string }>(ctx.app, `select status, error from jobs where id = $1`, [all.json().jobId]))[0]).toMatchObject({ status: 'failed', error: expect.stringContaining(rows[2]!.label) });
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${id}/tmc-upload`, headers: bearer(agent), payload: {} })).statusCode).toBe(403);
  });

  it('with deleting on, clears a batch\'s old rows before uploading it, and clears old runs on the nightly job (15 Oct 2026)', async () => {
    const { id, rows } = await makeRun();
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/tmc/settings', headers: bearer(admin), payload: { deleteEnabled: true } })).json()).toMatchObject({ deleteEnabled: true, hasDeleteKey: false, clearAfterDays: 2 });
    const saved = await ctx.app.inject({ method: 'PUT', url: '/v1/tmc/settings', headers: bearer(admin), payload: { deleteKey: 'tmc-delete-key-123' } });
    expect(saved.json()).toMatchObject({ hasDeleteKey: true });
    expect(saved.body).not.toContain('tmc-delete-key-123');
    const calls = fakeFetch((req) => {
      if (req.url === TMC_DELETE) {
        if (req.headers['x-api-key'] !== 'tmc-delete-key-123') return json(401, { message: 'Unauthorized' });
        const ids = (JSON.parse(req.body) as { campaignids: string[] }).campaignids;
        return json(200, { deleted: ids.length * 7, byCampaign: Object.fromEntries(ids.map((i) => [i, 7])) });
      }
      return json(201, { ok: true });
    });
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[0]!.id] });
    // The delete went first, with the key, for that batch only; then the rows.
    expect(calls.map((c) => c.url)).toEqual([TMC_DELETE, TMC]);
    expect(JSON.parse(calls[0]!.body)).toEqual({ campaignids: [rows[0]!.label] });
    expect((await q<{ tmc_deleted: number; tmc_rows: number }>(ctx.app, `select tmc_deleted, tmc_rows from batches where id = $1`, [rows[0]!.id]))[0]).toEqual({ tmc_deleted: 7, tmc_rows: 5 });
    // tmc restarting (503, 502 from nginx, a dropped connection) is tried again after a short wait, then given up: nothing is uploaded for that batch, and the batch says why.
    restoreFetch();
    const calls2 = fakeFetch((req) => (req.url === TMC_DELETE ? json(503, { message: 'Delete endpoint is not configured' }) : json(201, {})));
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[1]!.id] });
    expect(calls2.map((c) => c.url)).toEqual([TMC_DELETE, TMC_DELETE, TMC_DELETE, TMC_DELETE]);
    expect((await q<{ tmc_error: string; tmc_uploaded_at: string | null }>(ctx.app, `select tmc_error, tmc_uploaded_at from batches where id = $1`, [rows[1]!.id]))[0]).toMatchObject({ tmc_error: expect.stringContaining('Old rows could not be cleared, nothing uploaded · tmc delete, HTTP 503'), tmc_uploaded_at: null });
    // Two 502s while tmc comes up, then a good answer: the batch goes through.
    restoreFetch();
    let attempts = 0;
    const calls2b = fakeFetch((req) => {
      if (req.url !== TMC_DELETE) return json(201, {});
      attempts++;
      return attempts <= 2 ? new Response('<html>502 Bad Gateway</html>', { status: 502 }) : json(200, { deleted: 0, byCampaign: { [rows[1]!.label]: 0 } });
    });
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[1]!.id] });
    expect(calls2b.map((c) => c.url)).toEqual([TMC_DELETE, TMC_DELETE, TMC_DELETE, TMC]);
    expect((await q<{ tmc_deleted: number; tmc_rows: number; tmc_error: string | null }>(ctx.app, `select tmc_deleted, tmc_rows, tmc_error from batches where id = $1`, [rows[1]!.id]))[0]).toEqual({ tmc_deleted: 0, tmc_rows: 5, tmc_error: null });
    // A wrong key (401) and a 200 without byCampaign are fatal at once, never tried again.
    restoreFetch();
    const calls2c = fakeFetch((req) => (req.url === TMC_DELETE ? json(401, { message: 'Unauthorized' }) : json(201, {})));
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[2]!.id] });
    expect(calls2c.map((c) => c.url)).toEqual([TMC_DELETE]);
    expect((await q<{ tmc_error: string }>(ctx.app, `select tmc_error from batches where id = $1`, [rows[2]!.id]))[0]!.tmc_error).toContain('HTTP 401');
    restoreFetch();
    const calls2d = fakeFetch((req) => (req.url === TMC_DELETE ? json(200, { ok: true }) : json(201, {})));
    await runJob(ctx.app, QUEUES.batchTmcUpload, { runId: id, batchIds: [rows[2]!.id] });
    expect(calls2d.map((c) => c.url)).toEqual([TMC_DELETE]);
    expect((await q<{ tmc_error: string }>(ctx.app, `select tmc_error from batches where id = $1`, [rows[2]!.id]))[0]!.tmc_error).toContain('unexpected reply');
    // Nightly clearing: only runs older than 2 days, only batches that are on tmc (the third never got there); a dry run just counts; past its deadline it stops before calling.
    restoreFetch();
    const calls3 = fakeFetch((req) => { const ids = (JSON.parse(req.body) as { campaignids: string[] }).campaignids; return json(200, { deleted: ids.length * 5, byCampaign: Object.fromEntries(ids.map((i) => [i, 5])) }); });
    expect(await clearOldFromTmc(ctx.app, new Date(), true)).toEqual({ batches: 0, deleted: 0, runs: [], error: null });
    const sent3DaysAgo = daysFromToday(-3);
    await q(ctx.app, `update batch_runs set label_suffix = $2, sheet_tab = $2 || ' - 11 AM' where id = $1`, [id, sent3DaysAgo]);
    const dry = await ctx.app.inject({ method: 'POST', url: '/v1/tmc/clear-old', headers: bearer(admin), payload: { dryRun: true } });
    expect(dry.json()).toEqual({ batches: 2, deleted: 0, runs: [`${sent3DaysAgo} - 11 AM`], error: null });
    expect(await clearOldFromTmc(ctx.app, new Date(), false, -1)).toMatchObject({ batches: 2, deleted: 0, error: expect.stringContaining('Stopped after 0 min with 2 batches left') });
    expect(calls3).toHaveLength(0);
    const real = await ctx.app.inject({ method: 'POST', url: '/v1/tmc/clear-old', headers: bearer(admin), payload: { dryRun: false } });
    expect(real.json()).toEqual({ batches: 2, deleted: 10, runs: [`${sent3DaysAgo} - 11 AM`], error: null });
    expect(JSON.parse(calls3[0]!.body)).toEqual({ campaignids: [rows[0]!.label, rows[1]!.label] });
    expect((await q<{ tmc_deleted: number; cleared: string | null }>(ctx.app, `select tmc_deleted, tmc_cleared_at::text as cleared from batches where id = $1`, [rows[0]!.id]))[0]).toMatchObject({ tmc_deleted: 12 });
    expect(await clearOldFromTmc(ctx.app, new Date(), true)).toMatchObject({ batches: 0 });
    const manager = await loginAs(ctx.app, 'manager');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/tmc/clear-old', headers: bearer(manager), payload: { dryRun: true } })).statusCode).toBe(403);
  });

  it('clears by the send date, not the day the run was made (29 Oct 2026)', async () => {
    expect([sendDateFrom('29-10-2026-Eve'), sendDateFrom('29-10-2026 - 11 AM'), sendDateFrom('31-02-2026'), sendDateFrom('Batch 29'), sendDateFrom(null)]).toEqual(['2026-10-29', '2026-10-29', null, null, null]);
    await seedContacts(ctx.app, 8, 900);
    await q(ctx.app, `update contacts set name = 'Lead Person'`);
    const ahead = await makeRun(daysFromToday(1), 5), past = await makeRun(daysFromToday(-3), 5), unnamed = await makeRun(daysFromToday(0), 5);
    await q(ctx.app, `update batches set tmc_uploaded_at = now()`);
    // All three were made 3 days ago; one is for tomorrow, one went out 3 days ago, one has no date in its names.
    await q(ctx.app, `update batch_runs set created_at = now() - interval '3 days'`);
    await q(ctx.app, `update batch_runs set label_suffix = null, sheet_tab = 'Evening run' where id = $1`, [unnamed.id]);
    const dry = await clearOldFromTmc(ctx.app, new Date(), true);
    expect(dry).toMatchObject({ batches: 2, deleted: 0, error: null });
    expect([...dry.runs].sort()).toEqual([`${daysFromToday(-3)} - 11 AM`, 'Evening run'].sort());
    // The run for tomorrow is left alone even a day later; once its send date is 3 days back it goes.
    expect((await clearOldFromTmc(ctx.app, new Date(Date.now() + 86_400_000), true)).runs).not.toContain(`${daysFromToday(1)} - 11 AM`);
    expect((await clearOldFromTmc(ctx.app, new Date(Date.now() + 4 * 86_400_000), true)).runs).toContain(`${daysFromToday(1)} - 11 AM`);
    expect(ahead.rows).toHaveLength(1);
    expect(past.rows).toHaveLength(1);
  });

  it('uploads by itself after the sheet is written, once the switch is on', async () => {
    const { id } = await makeRun();
    const queued = async () => (await q<{ n: number }>(ctx.app, `select count(*)::int as n from jobs where type = 'batch.tmc_upload' and params->>'runId' = $1`, [id]))[0]!.n;
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/tmc/settings', headers: bearer(admin) })).json()).toMatchObject({ enabled: false, url: TMC, chunkSize: 500, parallel: 5, deleteEnabled: false, deleteUrl: TMC_DELETE, clearAfterDays: 2, hasDeleteKey: false });
    await exportRunToSheet(ctx.app, id);
    expect(await queued()).toBe(0);
    await ctx.app.inject({ method: 'PUT', url: '/v1/tmc/settings', headers: bearer(admin), payload: { enabled: true } });
    await exportRunToSheet(ctx.app, id);
    expect(await queued()).toBe(1);
    const manager = await loginAs(ctx.app, 'manager');
    expect((await ctx.app.inject({ method: 'PUT', url: '/v1/tmc/settings', headers: bearer(manager), payload: { enabled: false } })).statusCode).toBe(403);
  });
});
