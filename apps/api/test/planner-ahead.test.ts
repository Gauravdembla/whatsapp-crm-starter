import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { numberHistory } from '../src/modules/planner/waba.js';
import { istToday } from '../src/modules/planner/auto.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const day = (n: number) => new Date(Date.parse(`${istToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const [X, Y, Z, A, B, C] = ['+918153388518', '+918153388519', '+918153388520', '+918253388518', '+918253388519', '+918253388520'] as [string, string, string, string, string, string];
interface Row { number: string; use: boolean; batches: number; reason: string }

/** Own file and app: planner.test.ts is at the login route's 10-a-minute limit. */
describe('planner: plans made days ahead see each other\'s WABA numbers (29 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct-file', privateKey } });
    fakeFetch((req) => (req.url === GOOGLE_TOKEN_URL ? json(200, { access_token: 't', expires_in: 3600 }) : json(404, {})));
    // X, Y and Z are fresh GREEN numbers and would go first; A, B and C are fresh RED ones (3 batches each).
    await q(ctx.app, `insert into waba_numbers (number, bm, platform, sheet_quality, sheet_status) values
      ($1, 'BM14', 'wa.team', 'GREEN', 'CONNECTED'), ($2, 'BM14', 'wa.team', 'GREEN', 'CONNECTED'), ($3, 'BM14', 'wa.team', 'GREEN', 'CONNECTED'),
      ($4, 'NS2', 'wa.team', 'RED', 'CONNECTED'), ($5, 'NS2', 'wa.team', 'RED', 'CONNECTED'), ($6, 'NS2', 'wa.team', 'RED', 'CONNECTED')`, [X, Y, Z, A, B, C]);
  });

  const otherPlan = (targetDate: string, status: string, numbers: string[], deleted = false) => q(ctx.app,
    `insert into planner_plans (id, target_date, sheet_tab, status, settings, waba_rows, deleted_at) values (gen_random_uuid(), $1, 'T', $2, '{}', $3::jsonb, $4)`,
    [targetDate, status, JSON.stringify(numbers.map((number) => ({ number, use: true, batches: 4 }))), deleted ? new Date() : null]);

  const build = async (targetDate: string) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/planner/plans', headers: bearer(admin), payload: { targetDate, total: 8000, testSize: 100 } });
    expect(r.statusCode, r.body).toBe(202);
    await runJob(ctx.app, QUEUES.plannerSuggest, { planId: r.json().id, jobId: r.json().jobId });
    const plan = (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${r.json().id}`, headers: bearer(admin) })).json();
    expect(plan.status, plan.error).toBe('ready');
    expect(plan.facts.wabaError).toBeNull();
    return plan as { id: string; wabaRows: Row[]; facts: { wabaCarries: number; peopleCut: number } };
  };
  const picked = (rows: Row[]) => rows.filter((r) => r.use).map((r) => r.number).sort();

  it('a used plan for D+1 holding X and Y keeps them out of D+2\'s first pass; a plan for D+3 keeps Z out too', async () => {
    await otherPlan(day(1), 'used', [X, Y]);
    await otherPlan(day(3), 'ready', [Z]);
    // Discarded and deleted plans, and plans for days already gone, count for nothing.
    await otherPlan(day(1), 'discarded', [A]);
    await otherPlan(day(1), 'ready', [B], true);
    await otherPlan(day(-1), 'used', [C]);
    const { history, plannedNext } = await numberHistory(ctx.app, day(2));
    expect(history.map((h) => [h.number, h.lastUsed, h.daysUsed, h.planned]).sort()).toEqual([[X, day(1), 1, true], [Y, day(1), 1, true]]);
    expect([...plannedNext]).toEqual([[Z, day(3)]]);

    const plan = await build(day(2));
    expect(picked(plan.wabaRows)).toEqual([A, B, C]);
    const by = new Map(plan.wabaRows.map((r) => [r.number, r]));
    expect(by.get(X)).toMatchObject({ use: false, spare: false });
    expect(by.get(X)!.reason).toMatch(/^Planned for \d{2} \w{3}: rests today; the run is cut instead$/);
    expect(by.get(Z)!.reason).toMatch(/^Planned for \d{2} \w{3}: rests today; the run is cut instead$/);
    // Picking again for the same plan does not see the plan itself as "planned elsewhere".
    await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/waba-resuggest`, headers: bearer(admin) });
    await runJob(ctx.app, QUEUES.plannerWabaResuggest, { planId: plan.id });
    const again = (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${plan.id}`, headers: bearer(admin) })).json() as { wabaRows: Row[] };
    expect(picked(again.wabaRows)).toEqual([A, B, C]);
  });

  it('never uses a planned number: the plan says what the rested numbers carry and how many people it cut (29 Oct 2026)', async () => {
    await otherPlan(day(1), 'used', [X, Y, Z, A]);
    const plan = await build(day(2));
    expect(plan.wabaRows.filter((r) => r.use).map((r) => [r.number, r.batches])).toEqual([[B, 3], [C, 3]]);
    expect(plan.facts).toMatchObject({ wabaCarries: 6, peopleCut: 2000 });
  });
});
