import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { createConnection, fakeProvider, insertTemplate, phone, q, runJob, seedAdmin, seedContacts, VALID_PARAMS, type FakeProvider } from './messaging-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { exportRunToSheet, reserveRun } from '../src/jobs/batch-reserve.js';
import { fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { generateKeyPairSync } from 'node:crypto';
import { batchLabel, istDateLabel } from '../src/modules/batches/service.js';
import { pumpConnection } from '../src/jobs/connection-pump.js';

describe('batches (daily fresh-data workflow)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let provider: FakeProvider;
  let H: Record<string, string>;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    provider = fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
  });

  const freshCount = async () => (await ctx.app.inject({ method: 'GET', url: '/v1/fresh-count', headers: H })).json() as { estimate: number; exact: boolean };

  it('label format collapses empty parts', () => {
    expect(batchLabel('AOE', 3, '21-09-2026')).toBe('AOE-Batch-3-B1-B10-21-09-2026-AOEWEB');
    expect(batchLabel(undefined, 1, undefined, '')).toBe('Batch-1-B1-B10');
    expect(batchLabel('', 2, 'X', null)).toBe('Batch-2-B1-B10-X');
    // the owner's IDs: batches named in groups of ten, as in Live Campaign Data on 4 Oct 2026.
    expect(batchLabel('Batch', 1, '04-10-2026')).toBe('Batch-1-B1-B10-04-10-2026-AOEWEB');
    expect(batchLabel('Batch', 10, '04-10-2026')).toBe('Batch-10-B1-B10-04-10-2026-AOEWEB');
    expect(batchLabel('Batch', 11, '04-10-2026')).toBe('Batch-11-B11-B20-04-10-2026-AOEWEB');
    expect(batchLabel('Batch', 99, '04-10-2026')).toBe('Batch-99-B91-B100-04-10-2026-AOEWEB');
    expect(batchLabel('AOE-batch', 7, undefined)).toBe('AOE-batch-7-B1-B10-AOEWEB');
    expect(istDateLabel(new Date('2026-09-21T20:00:00Z'))).toBe('22-09-2026');
  });

  it('reserves 1,000 seeded contacts into batches with correct sizes and labels, decrementing fresh-count', async () => {
    await seedContacts(ctx.app, 1000);
    await ctx.pool.query(`update contacts set suppressed_at = now() where phone_e164 = $1`, [phone(10)]);
    await ctx.pool.query(`update contacts set lifecycle = 'customer' where phone_e164 = $1`, [phone(11)]);
    await ctx.pool.query('analyze contacts');
    expect(await freshCount()).toEqual({ estimate: 998, exact: true });

    const r = await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 1000, batchSize: 300, labelPrefix: 'AOE', exportTarget: 'csv' } });
    expect(r.statusCode, r.body).toBe(201);
    const run = r.json();
    expect(run.status).toBe('reserving');
    expect(run.batches.map((b: { label: string }) => b.label)).toEqual([1, 2, 3, 4].map((i) => `AOE-Batch-${i}-B1-B10-${istDateLabel()}-AOEWEB`));
    expect(run.jobId).toBeTruthy();
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 10, batchSize: 5, labelPrefix: 'AOE' } })).statusCode).toBe(409);

    await runJob(ctx.app, QUEUES.batchReserve, { jobId: run.jobId, runId: run.id });
    const d = (await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}`, headers: H })).json();
    expect(d.status).toBe('ready');
    expect(d.reservedCount).toBe(998);
    expect(d.progress.percent).toBe(100);
    expect(d.batches.map((b: { memberCount: number }) => b.memberCount)).toEqual([300, 300, 300, 98]);
    expect(await freshCount()).toEqual({ estimate: 0, exact: true });

    const members = await q<{ n: number; distinct_phones: number }>(ctx.app, `select count(*)::int as n, count(distinct phone_e164)::int as distinct_phones from batch_members`);
    expect(members[0]).toEqual({ n: 998, distinct_phones: 998 });
    const first = await q<{ phone_e164: string; wa_batch_label: string }>(ctx.app, `select m.phone_e164, c.wa_batch_label from batch_members m join batches b on b.id = m.batch_id join contacts c on c.id = m.contact_id where b.seq = 1 order by c.created_at, c.id limit 1`);
    expect(first[0]).toEqual({ phone_e164: phone(0), wa_batch_label: `AOE-Batch-1-B1-B10-${istDateLabel()}-AOEWEB` });
    const usage = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where kind = 'whatsapp_export' and batch_label like 'AOE-Batch-%'`);
    expect(usage[0]!.n).toBe(998);
    const exported = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where last_wa_export_at is not null and wa_export_count = 1`);
    expect(exported[0]!.n).toBe(998);
    const job = await q<{ status: string; processed: number }>(ctx.app, `select status, processed from jobs where id = $1`, [run.jobId]);
    expect(job[0]).toEqual({ status: 'succeeded', processed: 998 });

    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}/export.csv`, headers: H });
    const lines = csv.body.trim().split('\n');
    expect(lines[0]).toBe('Batch,Name,Mobile');
    expect(lines.length).toBe(999);
    expect(lines[1]).toBe(`AOE-Batch-1-B1-B10-${istDateLabel()}-AOEWEB,Lead 0,${phone(0).slice(1)}`);
  });

  it('stops when fresh contacts run out and drops empty batches', async () => {
    await seedContacts(ctx.app, 120);
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 500, batchSize: 100 } });
    const run = r.json();
    expect(run.batches[0].label).toBe(`Batch-1-B1-B10-${istDateLabel()}-AOEWEB`);
    const res = await reserveRun(ctx.app, run.id);
    expect(res).toEqual({ reserved: 120, batches: 2 });
    const d = (await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}`, headers: H })).json();
    expect(d.batches.map((b: { memberCount: number }) => b.memberCount)).toEqual([100, 20]);
  });

  it('still dispatches the Sheet export when reserve is retried after the run is ready', async () => {
    await seedContacts(ctx.app, 50);
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 50, batchSize: 25, exportTarget: 'sheet' } })).json();
    const exportJobs = async () => (await q<{ n: number }>(ctx.app, `select count(*)::int as n from pgboss.job where name = $1 and data->>'runId' = $2`, [QUEUES.batchExport, run.id]))[0]!.n;
    await reserveRun(ctx.app, run.id);
    expect(await exportJobs()).toBe(1);

    await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
    expect(await reserveRun(ctx.app, run.id)).toEqual({ reserved: 50, batches: 0 });
    expect(await exportJobs()).toBe(1);
    await reserveRun(ctx.app, run.id);
    expect(await exportJobs()).toBe(1);

    await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
    await q(ctx.app, `update batch_runs set status = 'exported' where id = $1`, [run.id]);
    await reserveRun(ctx.app, run.id);
    expect(await exportJobs()).toBe(0);
  });

  it('reports what happened to the Sheet export, not just what was asked for', async () => {
    await seedContacts(ctx.app, 20);
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 20, batchSize: 10, exportTarget: 'sheet' } })).json();
    expect(run.exportState).toBe('waiting');
    const state = async () => {
      const d = (await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}`, headers: H })).json();
      const listed = (await ctx.app.inject({ method: 'GET', url: '/v1/batch-runs', headers: H })).json().data.find((r: { id: string }) => r.id === run.id);
      expect(listed.exportState).toBe(d.exportState);
      return d as { exportState: string; sheetUrl: string | null };
    };
    const exportNow = () => ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/export`, headers: H, payload: { target: 'sheet' } });

    await reserveRun(ctx.app, run.id);
    expect((await state()).exportState).toBe('queued');
    expect((await exportNow()).statusCode).toBe(409);

    await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
    expect((await state()).exportState).toBe('not_exported');
    expect((await exportNow()).statusCode).toBe(202);
    expect((await state()).exportState).toBe('exporting');

    await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
    expect((await state()).exportState).toBe('not_exported');
    await q(ctx.app, `update batch_runs set status = 'ready', error = 'Sheet not shared with the service account' where id = $1`, [run.id]);
    expect((await state()).exportState).toBe('failed');
    await q(ctx.app, `update batch_runs set status = 'exported', error = null, sheet_spreadsheet_id = 'abc' where id = $1`, [run.id]);
    expect(await state()).toMatchObject({ exportState: 'exported', sheetUrl: 'https://docs.google.com/spreadsheets/d/abc' });
  });

  it('writes the Sheet tab named as the batches are, with one header however many runs land in it', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: H, payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'batch-sheet-0123456789', privateKey } });
    const tabs = new Set<string>(['Sheet1']);
    const appended: { tab: string; rows: string[][] }[] = [];
    const tabOf = (url: string) => decodeURIComponent(url.split('/values/')[1]!.split('!')[0]!).replace(/^'|'$/g, '');
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600, token_type: 'Bearer' });
      if (req.url.endsWith(':batchUpdate')) { tabs.add(JSON.parse(req.body).requests[0].addSheet.properties.title); return json(200, {}); }
      if (req.url.includes(':append')) { appended.push({ tab: tabOf(req.url), rows: JSON.parse(req.body).values }); return json(200, { updates: { updatedRows: 1 } }); }
      if (req.url.includes('/values/')) { const tab = tabOf(req.url); return json(200, appended.some((a) => a.tab === tab) ? { values: [['Batch']] } : {}); }
      return json(200, { spreadsheetId: 'batch-sheet-0123456789', properties: { title: 'Batches' }, sheets: [...tabs].map((title) => ({ properties: { title } })) });
    });
    try {
      await seedContacts(ctx.app, 20);
      const mk = async (prefix: string) => {
        const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 10, batchSize: 5, labelPrefix: prefix, labelSuffix: '28-09-2026', exportTarget: 'sheet' } })).json();
        await reserveRun(ctx.app, run.id);
        await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
        expect(await exportRunToSheet(ctx.app, run.id)).toMatchObject({ rows: 10 });
        return run.id;
      };
      const first = await mk('A');
      expect((await q<{ sheet_tab: string; status: string }>(ctx.app, 'select sheet_tab, status from batch_runs where id = $1', [first]))[0]).toEqual({ sheet_tab: '28-09-2026', status: 'exported' });
      expect(tabs.has('28-09-2026')).toBe(true);
      expect(appended.map((a) => a.tab)).toEqual(['28-09-2026']);
      expect(appended[0]!.rows[0]).toEqual(['Batch', 'Name', 'Mobile']);
      expect(appended[0]!.rows).toHaveLength(11);
      expect(appended[0]!.rows[1]![0]).toBe('A-Batch-1-B1-B10-28-09-2026-AOEWEB');

      await mk('B');
      expect(appended).toHaveLength(2);
      expect(appended[1]!.rows).toHaveLength(10);
      expect(appended[1]!.rows[0]![0]).toBe('B-Batch-1-B1-B10-28-09-2026-AOEWEB');

      // A tab typed on the run (the webinar time) wins over the suffix.
      const timed = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 5, batchSize: 5, labelPrefix: 'C', labelSuffix: '28-09-2026', sheetTab: '28-09-2026 - 11 AM', exportTarget: 'sheet' } })).json();
      expect(timed.sheetTab).toBe('28-09-2026 - 11 AM');
      expect((await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 5, batchSize: 5, labelPrefix: 'D', sheetTab: 'bad/tab', exportTarget: 'sheet' } })).statusCode).toBe(400);
    } finally {
      restoreFetch();
    }
  });

  it('copies the Temp tab and fills A, B and C below its header when the file has one', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: H, payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct-sheet-0123456789', privateKey } });
    const tabs = [{ title: 'Live Campaign Data', sheetId: 5, index: 0, rows: 900 }, { title: 'Temp', sheetId: 77, index: 1, rows: 2 }];
    const updates: unknown[] = [];
    const writes: { url: string; rows: string[][] }[] = [];
    fakeFetch((req) => {
      if (req.url === GOOGLE_TOKEN_URL) return json(200, { access_token: 't', expires_in: 3600, token_type: 'Bearer' });
      if (req.url.endsWith(':batchUpdate')) {
        const r = JSON.parse(req.body).requests[0];
        updates.push(r);
        if (r.duplicateSheet) { tabs.push({ title: r.duplicateSheet.newSheetName, sheetId: 901, index: r.duplicateSheet.insertSheetIndex, rows: 2 }); return json(200, { replies: [{ duplicateSheet: { properties: { sheetId: 901 } } }] }); }
        return json(200, { replies: [{}] });
      }
      if (req.url.includes(':append')) throw new Error('no append on a Temp copy');
      if (req.method === 'PUT' && req.url.includes('/values/')) { writes.push({ url: decodeURIComponent(req.url), rows: JSON.parse(req.body).values }); return json(200, {}); }
      if (req.url.includes('/values/')) return json(200, { values: [['Campaign Batch ID'], ...writes.flatMap((w) => w.rows.map((r) => [r[0]]))] });
      return json(200, { spreadsheetId: 'oct-sheet-0123456789', properties: { title: 'Batch Data - Oct 2026' }, sheets: tabs.map((t) => ({ properties: { title: t.title, sheetId: t.sheetId, index: t.index, gridProperties: { rowCount: t.rows } } })) });
    });
    try {
      await seedContacts(ctx.app, 20);
      const mk = async (prefix: string) => {
        const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 10, batchSize: 5, labelPrefix: prefix, sheetTab: '05-10-2026 - 11 AM', exportTarget: 'sheet' } })).json();
        await reserveRun(ctx.app, run.id);
        await q(ctx.app, `delete from pgboss.job where name = $1`, [QUEUES.batchExport]);
        expect(await exportRunToSheet(ctx.app, run.id)).toMatchObject({ rows: 10 });
      };
      await mk('A');
      expect(updates).toEqual([
        { duplicateSheet: { sourceSheetId: 77, insertSheetIndex: 2, newSheetName: '05-10-2026 - 11 AM' } },
        { appendDimension: { sheetId: 901, dimension: 'ROWS', length: 9 } },
      ]);
      expect(writes).toHaveLength(1);
      expect(writes[0]!.url).toContain("/values/'05-10-2026 - 11 AM'!A2?valueInputOption=RAW");
      expect(writes[0]!.rows).toHaveLength(10);
      expect(writes[0]!.rows[0]).toEqual([expect.stringMatching(/^A-Batch-1/), expect.any(String), expect.stringMatching(/^\d+$/)]);
      expect(writes[0]!.rows.every((r) => r.length === 3)).toBe(true);

      // A second run into the same tab goes below the first, with no second copy and no header.
      await mk('B');
      expect(updates.filter((u) => (u as { duplicateSheet?: unknown }).duplicateSheet)).toHaveLength(1);
      expect(writes[1]!.url).toContain("!A12?");
    } finally {
      restoreFetch();
    }
  });

  it('allocates senders round-robin and creates one submitted campaign per batch', async () => {
    await seedContacts(ctx.app, 90);
    const a = await createConnection(ctx.app, H, 'Sender A');
    const b = await createConnection(ctx.app, H, 'Sender B');
    await insertTemplate(ctx.app, a.id, 'daily_offer');
    await insertTemplate(ctx.app, b.id, 'daily_offer');
    const run = (await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: H, payload: { count: 90, batchSize: 30, labelPrefix: 'D' } })).json();
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/allocate`, headers: H, payload: { strategy: 'round_robin' } })).statusCode).toBe(409);
    await reserveRun(ctx.app, run.id);
    const alloc = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/allocate`, headers: H, payload: { strategy: 'round_robin' } });
    expect(alloc.statusCode, alloc.body).toBe(200);
    expect(alloc.json().batches.map((x: { connectionName: string; status: string }) => [x.connectionName, x.status])).toEqual([['Sender A', 'assigned'], ['Sender B', 'assigned'], ['Sender A', 'assigned']]);

    const cc = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/create-campaigns`, headers: H, payload: { templateName: 'daily_offer', ...VALID_PARAMS, scheduleType: 'immediate' } });
    expect(cc.statusCode, cc.body).toBe(201);
    expect(cc.json().campaigns.map((c: { name: string }) => c.name)).toEqual([[1, 'A'], [2, 'B'], [3, 'A']].map(([i, x]) => `D-Batch-${i}-B1-B10-${istDateLabel()}-AOEWEB-Sender ${x}`));
    expect(cc.json().run.batches.every((x: { status: string; campaignId: string }) => x.status === 'campaigned' && x.campaignId)).toBe(true);
    const list = (await ctx.app.inject({ method: 'GET', url: '/v1/campaigns', headers: H })).json();
    expect(list.data.every((c: { status: string; audienceType: string }) => c.status === 'queued' && c.audienceType === 'batch')).toBe(true);
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/create-campaigns`, headers: H, payload: { templateName: 'daily_offer', ...VALID_PARAMS } })).statusCode).toBe(400);

    for (const c of cc.json().campaigns as { campaignId: string }[]) {
      await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c.campaignId });
      await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c.campaignId });
    }
    await pumpConnection(ctx.app, a.id);
    await pumpConnection(ctx.app, b.id);
    expect(provider.sent.length).toBe(90);
    const labels = new Set(provider.sent.map((m) => (m.components[1]!.parameters[1] as { text: string }).text));
    expect(labels).toEqual(new Set([1, 2, 3].map((i) => `D-Batch-${i}-B1-B10-${istDateLabel()}-AOEWEB`)));
    const batches = (await ctx.app.inject({ method: 'GET', url: '/v1/batches?status=campaigned&q=D-Batch', headers: H })).json();
    expect(batches.data.length).toBe(3);
  });

  it('imports a CSV of name/phone/email/batch label via multipart', async () => {
    await seedContacts(ctx.app, 2);
    const boundary = 'xxBOUNDARYxx';
    const csv = ['Name,Mobile,Email,Batch', `Asha,${phone(0).slice(1)},asha@x.com,Imp-1`, 'Bad,12,bad@x.com,Imp-1', 'Raj,9876501234,,Imp-1', 'Raj again,9876501234,,Imp-1', 'Meera,9876505678,meera@x.com,Imp-2'].join('\n');
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="batches.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`;
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/batches/import', headers: { ...H, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: body });
    expect(r.statusCode, r.body).toBe(201);
    const run = r.json();
    expect(run.kind).toBe('import');
    expect(run.batches.map((b: { label: string; memberCount: number }) => [b.label, b.memberCount])).toEqual([['Imp-1', 2], ['Imp-2', 1]]);
    const linked = await q<{ contact_id: string | null; name: string }>(ctx.app, `select contact_id, name from batch_members where phone_e164 = $1`, [phone(0)]);
    expect(linked[0]!.contact_id).not.toBeNull();
    expect(linked[0]!.name).toBe('Asha');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/batch-runs', headers: H })).json().data.length).toBe(1);
  });
});
