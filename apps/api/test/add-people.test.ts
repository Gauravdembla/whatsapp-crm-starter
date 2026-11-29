import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer } from './platform-helpers.js';
import { q, seedContacts } from './messaging-helpers.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';
import { addToRun } from '../src/modules/batches/top-up.js';
import { setSheetWriter } from '../src/modules/batches/sheets.js';

const TAB = '07-10-2026 - 11 AM';
const label = (n: number) => `R-Batch-${n}-B1-B10-07-10-2026-AOEWEB`;

describe('adding people to a finished run (7 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  const written: { tab: string; rows: string[][] }[] = [];
  beforeAll(async () => {
    ctx = await makeApp();
    setSheetWriter({ appendRows: async (_id, tab, rows) => { written.push({ tab, rows }); return { spreadsheetId: 'S', url: 'https://sheet', rows: rows.length }; } });
  });
  afterAll(async () => { setSheetWriter(null); await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    written.length = 0;
    admin = await loginAs(ctx.app, 'admin');
    const people = await seedContacts(ctx.app, 30);
    await q(ctx.app, `update contacts set name = 'Lead Person', lead_source = 'SET-B'`);
    await q(ctx.app, `update contacts set lead_source = 'SET-A' where id = any($1)`, [people.slice(0, 15).map((p) => p.id)]);
  });

  const batchSizes = async (runId: string) =>
    (await q<{ member_count: number }>(ctx.app, `select member_count from batches where run_id = $1 order by seq`, [runId])).map((b) => b.member_count);

  it('adds whole batches after the last one from the chosen sets, and writes only them below the run in its tab', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/batch-runs', headers: bearer(admin), payload: {
      batchSize: 5, labelPrefix: 'R', labelSuffix: '07-10-2026', exportTarget: 'sheet', sheetTab: TAB,
      audience: { include: { leadSourceQuotas: [{ source: 'SET-A', limit: 7 }] }, limit: 20 },
    } });
    expect(res.statusCode, res.body).toBe(201);
    const run = res.json();
    await reserveRun(ctx.app, run.id);
    expect(await batchSizes(run.id)).toEqual([5, 2]);
    await q(ctx.app, `update batch_runs set status = 'exported' where id = $1`, [run.id]);

    const s = await ctx.app.inject({ method: 'GET', url: `/v1/batch-runs/${run.id}/add-people`, headers: bearer(admin) });
    expect(s.json()).toMatchObject({ requested: 20, reserved: 7, missing: 13, count: 10, sources: [{ source: 'SET-A', count: 10 }] });

    const add = await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/add-people`, headers: bearer(admin), payload: { quotas: [{ source: 'SET-B', count: 10 }] } });
    expect(add.statusCode, add.body).toBe(200);
    expect(add.json()).toEqual({ added: 10, batches: 2, firstLabel: label(3), lastLabel: label(4), sheetRows: 10, sheetError: null });
    // The short batch 2 is left as it was; the new people are in batches 3 and 4.
    expect(await batchSizes(run.id)).toEqual([5, 2, 5, 5]);
    expect(written).toEqual([{ tab: TAB, rows: expect.any(Array) }]);
    expect(written[0]!.rows.map((r) => r[0])).toEqual([...Array(5).fill(label(3)), ...Array(5).fill(label(4))]);
    const [check] = await q<{ total: number; distinct: number; from_b: number; stamped: number; reserved: number }>(ctx.app, `
      select count(*)::int as total, count(distinct m.contact_id)::int as distinct,
        count(*) filter (where b.seq > 2 and c.lead_source = 'SET-B')::int as from_b,
        count(*) filter (where b.seq > 2 and c.wa_batch_label = b.label)::int as stamped,
        (select reserved_count from batch_runs where id = $1) as reserved
      from batch_members m join batches b on b.id = m.batch_id join contacts c on c.id = m.contact_id where b.run_id = $1`, [run.id]);
    expect(check).toEqual({ total: 17, distinct: 17, from_b: 10, stamped: 10, reserved: 17 });

    // A second press while one is adding is refused; agents cannot add.
    const [one, two] = await Promise.allSettled([addToRun(ctx.app, run.id, [{ source: 'SET-B', count: 3 }], null), addToRun(ctx.app, run.id, [{ source: 'SET-B', count: 3 }], null)]);
    expect(one).toMatchObject({ status: 'fulfilled', value: { added: 3, firstLabel: label(5) } });
    expect(two).toMatchObject({ status: 'rejected', reason: { status: 409, code: 'add_running' } });
    const agent = await loginAs(ctx.app, 'agent');
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/batch-runs/${run.id}/add-people`, headers: bearer(agent), payload: { quotas: [{ source: 'SET-B', count: 1 }] } })).statusCode).toBe(403);
  });
});
