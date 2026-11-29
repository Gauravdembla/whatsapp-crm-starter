import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json } from './platform-helpers.js';
import { q, runJob, seedContacts } from './messaging-helpers.js';
import { GOOGLE_TOKEN_URL } from '../src/lib/google-sheets.js';
import { QUEUES } from '../src/plugins/boss.js';
import { reserveRun } from '../src/jobs/batch-reserve.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

/** Own file and app: planner.test.ts is at the login route's 10-a-minute limit. */
describe('planner: warm people (24 Oct 2026)', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    admin = await loginAs(ctx.app, 'admin');
    await ctx.app.inject({ method: 'PUT', url: '/v1/settings/google-sheets', headers: bearer(admin), payload: { clientEmail: 'svc@proj.iam.gserviceaccount.com', spreadsheetId: 'oct-file', privateKey } });
    await seedContacts(ctx.app, 1500);
    await q(ctx.app, `update contacts set name = 'Lead Person', lead_source = 'SALES-DB'`);
    fakeFetch((req) => (req.url === GOOGLE_TOKEN_URL ? json(200, { access_token: 't', expires_in: 3600 }) : json(404, {})));
  });

  const build = async (payload: Record<string, unknown> = {}) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/planner/plans', headers: bearer(admin), payload: { targetDate: '2026-10-05', total: 1000, testSize: 100, batchSize: 100, ...payload } });
    expect(r.statusCode, r.body).toBe(202);
    await runJob(ctx.app, QUEUES.plannerSuggest, { planId: r.json().id, jobId: r.json().jobId });
    return (await ctx.app.inject({ method: 'GET', url: `/v1/planner/plans/${r.json().id}`, headers: bearer(admin) })).json();
  };

  it('takes the warm people first: pressed Yes or attended, their own 1-day rest, a share of them (24 Oct 2026)', async () => {
    const leads = await q<{ id: string; phone_e164: string }>(ctx.app, `select id, phone_e164 from contacts where lifecycle = 'lead' and phone_e164 is not null and (name is null or name !~ '[^a-zA-Z .]') order by phone_e164 limit 4`);
    const [yes, att, fresh, todayMsg] = leads as [typeof leads[0], typeof leads[0], typeof leads[0], typeof leads[0]];
    // Both were messaged 3 days ago (inside the 7-day rest) and are warm; one more was messaged today and stays out.
    await q(ctx.app, `update contacts set last_wa_export_at = now() - interval '3 days' where id = any($1)`, [[yes.id, att.id]]);
    await q(ctx.app, `update contacts set last_wa_export_at = now() - interval '2 hours' where id = $1`, [todayMsg.id]);
    await q(ctx.app, `insert into webinar_yes_checks (id, webinar_tag, phone_e164, contact_id, button, pressed_at, status) values (gen_random_uuid(), 'T', $1, $2, 'Yes', now() - interval '3 days', 'in_sheet'), (gen_random_uuid(), 'T', $3, $4, 'Yes', now() - interval '1 day', 'in_sheet')`, [yes.phone_e164, yes.id, todayMsg.phone_e164, todayMsg.id]);
    await q(ctx.app, `insert into zoom_webinars (id, sheet_gid, tab_title, zoom_id, webinar_date, status) values ('00000000-0000-7000-8000-00000000aa01', 1, 'T', 'z1', current_date - 10, 'ok'), ('00000000-0000-7000-8000-00000000aa02', 2, 'Old', 'z2', current_date - 400, 'ok')`);
    await q(ctx.app, `insert into zoom_attendance (id, webinar_id, row_number, contact_id, present) values (gen_random_uuid(), '00000000-0000-7000-8000-00000000aa01', 1, $1, 1), (gen_random_uuid(), '00000000-0000-7000-8000-00000000aa02', 1, $2, 1)`, [att.id, fresh.id]);
    // Half of them on a first day (the owner, 24 Oct 2026: split over Saturday and Sunday): the share rounds, the rest waits.
    const half = await build({ warmYesDays: 30, warmAttendedDays: 120, warmShare: 50 });
    expect((half.dataRows as { source: string; take: number; available: number }[]).find((r) => r.source.startsWith('@warm:'))).toMatchObject({ available: 2, take: 1 });
    const plan = await build({ warmYesDays: 30, warmAttendedDays: 120, warmShare: 100, warmRestDays: 1 });
    expect(plan.status, plan.error).toBe('ready');
    const warm = (plan.dataRows as { source: string; label: string; take: number; available: number; tier: string }[]).find((r) => r.source.startsWith('@warm:'));
    // The Yes-presser and the recent attendee; not the one messaged today, not the attendee of 400 days ago.
    expect(warm).toMatchObject({ source: '@warm:30:120', available: 2, take: 2, tier: 'rule', label: 'Warm: pressed Yes in the last 30 days or attended a webinar in the last 120 days' });
    // The warm row comes first in the plan, before the lead-source sets.
    expect((plan.dataRows as { source: string }[]).findIndex((r) => r.source.startsWith('@warm:'))).toBe(0);
    const use = await ctx.app.inject({ method: 'POST', url: `/v1/planner/plans/${plan.id}/use`, headers: bearer(admin) });
    expect(use.statusCode, use.body).toBe(201);
    const [run] = await q<{ audience: { include: { leadSourceQuotas: { source: string; limit: number }[] }; exclude: { recentlyContactedDays: number } } }>(ctx.app, 'select audience from batch_runs where id = $1', [use.json().runId]);
    expect(run!.audience.include.leadSourceQuotas[0]).toEqual({ source: '@warm:30:120', limit: 2 });
    expect(run!.audience.exclude.recentlyContactedDays).toBe(1);
    await reserveRun(ctx.app, use.json().runId);
    const picked = await q<{ contact_id: string }>(ctx.app, `select m.contact_id from batch_members m join batches b on b.id = m.batch_id where b.run_id = $1 and m.contact_id = any($2)`, [use.json().runId, [yes.id, att.id, todayMsg.id]]);
    expect(picked.map((r) => r.contact_id).sort()).toEqual([yes.id, att.id].sort());
  });
});
