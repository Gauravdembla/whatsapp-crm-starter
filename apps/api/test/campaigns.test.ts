import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { createConnection, fakeProvider, insertTemplate, metaError, phone, q, runJob, seedAdmin, seedApiKey, seedContacts, VALID_PARAMS, type FakeProvider } from './messaging-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { pumpConnection } from '../src/jobs/connection-pump.js';
import { reconcile } from '../src/jobs/campaign-reconcile.js';
import { batches, batchRuns } from '@aoe/db';
import { newId } from '../src/lib/ids.js';

describe('campaign engine', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let provider: FakeProvider;
  let H: Record<string, string>;
  let conn: { id: string; name: string };
  let templateId: string;

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    provider = fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
    conn = await createConnection(ctx.app, H);
    templateId = await insertTemplate(ctx.app, conn.id);
  });

  const phonesAudience = (n: number) => ({ type: 'phones', phones: Array.from({ length: n }, (_, i) => ({ phone: phone(i), name: `Person ${i}` })) });
  const createCampaign = async (extra: Record<string, unknown> = {}) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: `Camp ${newId().slice(-10)}`, connectionId: conn.id, templateId, ...VALID_PARAMS, audience: phonesAudience(50), ...extra } });
    expect(r.statusCode, r.body).toBe(201);
    return r.json() as { id: string; status: string; stats: Record<string, number> };
  };
  const runEngine = async (campaignId: string) => {
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId });
    const pump = await pumpConnection(ctx.app, conn.id);
    await runJob(ctx.app, QUEUES.campaignFinalize, { campaignId });
    return pump;
  };
  const getCampaign = async (id: string) => (await ctx.app.inject({ method: 'GET', url: `/v1/campaigns/${id}`, headers: H })).json() as { status: string; stats: Record<string, number> };

  it('connections never expose the token, and test updates health fields', async () => {
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/connections', headers: H });
    const [c] = list.json();
    expect(c.hasToken).toBe(true);
    expect(c.tokenLast4).toBe('1234');
    expect(JSON.stringify(c)).not.toContain('EAAB-secret');
    const t = await ctx.app.inject({ method: 'POST', url: `/v1/connections/${conn.id}/test`, headers: H });
    expect(t.json().connection.qualityRating).toBe('GREEN');
    expect(t.json().connection.messagingTier).toBe('TIER_10K');
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/connections' })).statusCode).toBe(401);
  });

  it('rejects a wa.team send rate above the 6/s the provider allows, and accepts 6', async () => {
    const make = (ratePerSec: number) => ctx.app.inject({
      method: 'POST', url: '/v1/connections', headers: H,
      payload: { name: `WT-${ratePerSec}`, provider: 'wateam', phoneNumberId: `wt-${ratePerSec}`, apiBaseUrl: 'https://crmapi.com.bot/api/meta', accessToken: 'wateam-secret-token-1234', crmApiKey: 'ck', ratePerSec, sendConcurrency: 6 },
    });
    const tooFast = await make(7);
    expect(tooFast.statusCode).toBe(400);
    expect(tooFast.json().detail).toContain('cannot exceed 6');
    const ok = await make(6);
    expect(ok.statusCode).toBe(201);
    const id = ok.json().id as string;
    const patched = await ctx.app.inject({ method: 'PATCH', url: `/v1/connections/${id}`, headers: H, payload: { ratePerSec: 9 } });
    expect(patched.statusCode).toBe(400);
    // Meta Cloud keeps the schema's own bound, because its throughput depends on the number's tier.
    expect((await ctx.app.inject({ method: 'PATCH', url: `/v1/connections/${conn.id}`, headers: H, payload: { ratePerSec: 50 } })).statusCode).toBe(200);
  });

  it('templates.sync upserts from the provider and derives param metadata', async () => {
    provider.templates = [{ id: 'tpl-1', name: 'promo', language: 'en', status: 'APPROVED', category: 'MARKETING', parameter_format: 'NAMED', components: [
      { type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hi {{name}}, {{offer}} ends {{name}}' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Go', url: 'https://x.y/static' }, { type: 'COPY_CODE', text: 'Copy' }] },
    ] }];
    await runJob(ctx.app, QUEUES.templatesSync, { connectionId: conn.id });
    const r = await ctx.app.inject({ method: 'GET', url: `/v1/connections/${conn.id}/templates?status=APPROVED&q=pro`, headers: H });
    const [t] = r.json();
    expect(t.name).toBe('promo');
    expect(t.headerFormat).toBe('IMAGE');
    expect(t.headerParamCount).toBe(1);
    expect(t.bodyParamCount).toBe(2);
    expect(t.paramStyle).toBe('named');
    expect(t.buttons).toEqual([{ index: 0, type: 'URL', text: 'Go', url: 'https://x.y/static', has_param: false }, { index: 1, type: 'COPY_CODE', text: 'Copy', has_param: true }]);
    const gone = await q(ctx.app, `select deleted_at from message_templates where id = $1`, [templateId]);
    expect(gone[0]!['deleted_at']).not.toBeNull();
  });

  it('templates.sync keeps a 401 on the connection and leaves it out for a week, instead of failing every run (8 Oct 2026)', async () => {
    provider.listTemplates = async () => { throw new Error('templates fetch failed: HTTP 401 {"success":false,"error":"channel not active"}'); };
    const second = await createConnection(ctx.app, H, 'Sender B');
    // The direct sync does not throw (so pg-boss does not retry it), and the reason lands on the connection.
    await runJob(ctx.app, QUEUES.templatesSync, { connectionId: conn.id });
    const c = (await ctx.app.inject({ method: 'GET', url: `/v1/connections/${conn.id}`, headers: H })).json();
    expect(c.status).toBe('active');
    expect(c.templatesSyncError).toBe('Templates could not be read: HTTP 401 {"success":false,"error":"channel not active"}');
    expect(c.templatesSyncFailedAt).not.toBeNull();
    // A manual Sync templates shows as a failed job with the reason.
    const manual = await ctx.app.inject({ method: 'POST', url: `/v1/connections/${conn.id}/templates/sync`, headers: H });
    await runJob(ctx.app, QUEUES.templatesSync, { connectionId: conn.id, jobId: manual.json().jobId });
    expect((await q(ctx.app, `select status, error from jobs where id = $1`, [manual.json().jobId]))[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('channel not active') });
    // The 6-hourly fan-out skips it and still queues the healthy connection; after a week it is tried again.
    // The fan-out's jobs carry only the connection id; the manual sync above carries a tracked jobId too.
    const queued = async () => (await q<{ id: string }>(ctx.app, `select distinct data->>'connectionId' as id from pgboss.job where name = $1 and data->>'connectionId' is not null and data->>'jobId' is null`, [QUEUES.templatesSync])).map((r) => r.id);
    await runJob(ctx.app, QUEUES.templatesSync, {});
    expect(await queued()).toEqual([second.id]);
    await q(ctx.app, `update whatsapp_connections set templates_sync_failed_at = now() - interval '8 days' where id = $1`, [conn.id]);
    await runJob(ctx.app, QUEUES.templatesSync, {});
    expect((await queued()).sort()).toEqual([conn.id, second.id].sort());
    // A sync that works again clears the reason.
    provider.listTemplates = async () => provider.templates;
    await runJob(ctx.app, QUEUES.templatesSync, { connectionId: conn.id });
    const ok = (await ctx.app.inject({ method: 'GET', url: `/v1/connections/${conn.id}`, headers: H })).json();
    expect(ok).toMatchObject({ templatesSyncError: null, templatesSyncFailedAt: null });
    expect(ok.templatesSyncedAt).not.toBeNull();
    // Any other failure still throws, so pg-boss retries it.
    provider.listTemplates = async () => { throw new Error('templates fetch failed: HTTP 503 upstream down'); };
    await expect(runJob(ctx.app, QUEUES.templatesSync, { connectionId: conn.id })).rejects.toThrow('HTTP 503');
  });

  it('rejects parameters that do not match the template', async () => {
    const bad = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: 'Bad', connectionId: conn.id, templateId, bodyParams: ['only one'], headerParam: { kind: 'image', link: 'https://x.y/a.jpg' }, buttonParams: [{ index: 5, value: 'x' }], audience: phonesAudience(1) } });
    expect(bad.statusCode).toBe(400);
    const errors = bad.json().details.errors as string[];
    expect(errors.some((e) => e.includes('expects 2 body parameter'))).toBe(true);
    expect(errors.some((e) => e.includes('header is text'))).toBe(true);
    expect(errors.some((e) => e.includes('no button at index 5'))).toBe(true);
    const nl = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: 'NL', connectionId: conn.id, templateId, ...VALID_PARAMS, bodyParams: ['a\nb', 'c'], audience: phonesAudience(1) } });
    expect(nl.json().details.errors[0]).toContain('newlines');
  });

  it('end to end: phones audience of 50 → materialize → pump → sent with wamids, stats by trigger, completed', async () => {
    const c = await createCampaign();
    expect(c.status).toBe('draft');
    const s = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/submit`, headers: H });
    expect(s.json().status).toBe('queued');
    const pump = await runEngine(c.id);
    expect(pump.sent).toBe(50);
    expect(provider.sent.length).toBe(50);
    const msg = provider.sent.find((m) => m.to === phone(3).slice(1))!;
    expect(msg.name).toBe('hello_lead');
    expect(msg.components).toEqual([
      { type: 'header', parameters: [{ type: 'text', text: 'Person 3' }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Person 3' }, { type: 'text', text: '' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: `lead-${phone(3).slice(1)}` }] },
    ]);
    const rows = await q<{ status: string; wamid: string | null }>(ctx.app, `select status, wamid from campaign_recipients where campaign_id = $1`, [c.id]);
    expect(rows.length).toBe(50);
    expect(rows.every((r) => r.status === 'sent' && r.wamid?.startsWith('wamid.test.'))).toBe(true);
    const done = await getCampaign(c.id);
    expect(done.status).toBe('completed');
    expect(done.stats).toMatchObject({ total: 50, queued: 0, sending: 0, sent: 50, failed: 0 });
    const daily = await q<{ sent: number }>(ctx.app, `select sent from connection_daily_counts where connection_id = $1`, [conn.id]);
    expect(daily[0]!.sent).toBe(50);
    const ev = await ctx.app.inject({ method: 'GET', url: `/v1/campaigns/${c.id}/events`, headers: H });
    expect(ev.headers['content-type']).toContain('text/event-stream');
    expect(ev.body).toContain('"status":"completed"');
    expect(ev.body).toContain('event: end');
  });

  it('classifies provider errors: 4xx → failed, 190 → connection error and campaign paused, errors summary + resend-failed', async () => {
    const c = await createCampaign({ submit: true });
    provider.failWith = (to) => (to.endsWith('1') ? metaError(131026, 400, 'Message undeliverable') : null);
    const pump = await runEngine(c.id);
    expect(pump.failed).toBe(5);
    expect(pump.sent).toBe(45);
    const errs = (await ctx.app.inject({ method: 'GET', url: `/v1/campaigns/${c.id}/errors`, headers: H })).json();
    expect(errs).toEqual([{ errorCode: 131026, errorTitle: 'code_131026', count: 5, sample: 'Message undeliverable' }]);
    expect((await getCampaign(c.id)).stats).toMatchObject({ sent: 45, failed: 5 });
    const failedList = (await ctx.app.inject({ method: 'GET', url: `/v1/campaigns/${c.id}/recipients?status=failed&error_code=131026`, headers: H })).json();
    expect(failedList.data.length).toBe(5);

    provider.failWith = () => null;
    const rs = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/resend-failed`, headers: H, payload: {} });
    expect(rs.statusCode).toBe(201);
    const child = rs.json();
    expect(child.parentCampaignId).toBe(c.id);
    expect(child.audienceType).toBe('parent_failed');
    await runEngine(child.id);
    expect((await getCampaign(child.id)).stats).toMatchObject({ total: 5, sent: 5 });

    const c2 = await createCampaign({ submit: true, audience: phonesAudience(10) });
    provider.failWith = () => metaError(190, 401, 'Invalid OAuth access token');
    const p2 = await runEngine(c2.id);
    expect(p2.halted).toContain('190');
    const [cr] = await q<{ status: string; last_error: string }>(ctx.app, `select status, last_error from whatsapp_connections where id = $1`, [conn.id]);
    expect(cr!.status).toBe('error');
    const paused = await getCampaign(c2.id);
    expect(paused.status).toBe('paused');
    expect(paused.stats.queued).toBe(10);
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c2.id}/resume`, headers: H })).statusCode).toBe(409);
  });

  it('template errors pause only that campaign; transient errors requeue while attempts < 4', async () => {
    const c = await createCampaign({ submit: true, audience: phonesAudience(3) });
    provider.failWith = () => metaError(132001, 400, 'Template does not exist');
    await runEngine(c.id);
    const paused = await getCampaign(c.id);
    expect(paused.status).toBe('paused');
    expect(paused.stats.queued).toBe(3);
    const [pr] = await q<{ pause_reason: string }>(ctx.app, `select pause_reason from campaigns where id = $1`, [c.id]);
    expect(pr!.pause_reason).toContain('template_error');

    const c2 = await createCampaign({ submit: true, audience: phonesAudience(2) });
    provider.failWith = () => ({ code: 0, title: 'network', message: 'timeout', httpStatus: 0, network: true });
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c2.id });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c2.id });
    for (let i = 0; i < 5; i++) await pumpConnection(ctx.app, conn.id);
    const rows = await q<{ status: string; attempts: number; error_title: string }>(ctx.app, `select status, attempts, error_title from campaign_recipients where campaign_id = $1`, [c2.id]);
    expect(rows.every((r) => r.status === 'failed' && r.attempts === 4)).toBe(true);
  });

  it('reconcile reclaims stale sending rows and re-arms due scheduled campaigns', async () => {
    const c = await createCampaign({ submit: true, audience: phonesAudience(4) });
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c.id });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c.id });
    await ctx.pool.query(`update campaign_recipients set status = 'sending', claimed_at = now() - interval '10 minutes', attempts = case when phone_e164 = $2 then 3 else 1 end where campaign_id = $1`, [c.id, phone(0)]);
    const r = await reconcile(ctx.app);
    expect(r.reclaimed).toBe(4);
    const rows = await q<{ phone_e164: string; status: string; attempts: number; error_title: string | null }>(ctx.app, `select phone_e164, status, attempts, error_title from campaign_recipients where campaign_id = $1 order by id`, [c.id]);
    expect(rows.filter((x) => x.status === 'queued').length).toBe(3);
    const crashed = rows.find((x) => x.phone_e164 === phone(0))!;
    expect(crashed.status).toBe('failed');
    expect(crashed.error_title).toBe('unknown_after_crash');
    expect(crashed.attempts).toBe(3);
    expect((await getCampaign(c.id)).stats).toMatchObject({ queued: 3, sending: 0, failed: 1 });

    const sched = await createCampaign({ scheduleType: 'scheduled', scheduledAt: new Date(Date.now() + 3_600_000).toISOString(), audience: phonesAudience(1) });
    const sub = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${sched.id}/submit`, headers: H });
    expect(sub.json().status).toBe('scheduled');
    await ctx.pool.query(`update campaigns set scheduled_at = now() - interval '5 minutes' where id = $1`, [sched.id]);
    const r2 = await reconcile(ctx.app);
    expect(r2.started).toBeGreaterThanOrEqual(1);
    const tn = await createCampaign({ scheduleType: 'scheduled', scheduledAt: new Date(Date.now() + 3_600_000).toISOString(), audience: phonesAudience(1) });
    await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${tn.id}/submit`, headers: H });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${tn.id}/trigger-now`, headers: H })).json().status).toBe('queued');
  });

  it('pause/resume, cancel, duplicate, preview, test-send, csv export, delete rules', async () => {
    const c = await createCampaign({ submit: true, audience: phonesAudience(6) });
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId: c.id });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId: c.id });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/pause`, headers: H })).json().status).toBe('paused');
    expect((await pumpConnection(ctx.app, conn.id)).claimed).toBe(0);
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/resume`, headers: H })).json().status).toBe('running');
    expect((await pumpConnection(ctx.app, conn.id)).sent).toBe(6);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/campaigns/${c.id}`, headers: H })).statusCode).toBe(409);
    await runJob(ctx.app, QUEUES.campaignFinalize, { campaignId: c.id });

    const csv = await ctx.app.inject({ method: 'GET', url: `/v1/campaigns/${c.id}/export.csv?status=sent`, headers: H });
    expect(csv.statusCode).toBe(200);
    expect(csv.body.split('\n')[0]).toBe('Name,Mobile,Email,Status,ErrorCode,ErrorTitle,ErrorDetail,SentAt,DeliveredAt,ReadAt,FailedAt,Wamid');
    expect(csv.body.trim().split('\n').length).toBe(7);
    expect(csv.body).toContain(phone(1).slice(1));

    const pv = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/preview`, headers: H, payload: { sample: { name: 'Priya', batchLabel: 'Batch-9' } } });
    expect(pv.json().body).toBe('Hello Priya, your batch is Batch-9.');
    expect(pv.json().header).toBe('Hi Priya');
    const ts = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/test-send`, headers: H, payload: { phone: '9876543210' } });
    expect(ts.json().ok).toBe(true);
    expect(provider.sent.at(-1)!.to).toBe('919876543210');

    const dup = await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${c.id}/duplicate`, headers: H });
    expect(dup.json().status).toBe('draft');
    expect(dup.json().name).toContain('(copy)');
    await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${dup.json().id}/submit`, headers: H });
    expect((await ctx.app.inject({ method: 'POST', url: `/v1/campaigns/${dup.json().id}/cancel`, headers: H })).json().status).toBe('cancelled');
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/campaigns/${c.id}`, headers: H })).statusCode).toBe(200);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/campaigns?limit=1', headers: H });
    expect(list.json().data.length).toBe(1);
    expect(list.json().pageInfo.hasMore).toBe(false);
  });

  it('API keys create campaigns by connectionName/templateName/batchLabel with idempotency, and skip suppressed contacts', async () => {
    const key = await seedApiKey(ctx.app, ['campaigns:write', 'campaigns:read']);
    const runId = newId(), batchId = newId();
    await ctx.app.db.insert(batchRuns).values({ id: runId, batchSize: 10, status: 'ready' });
    await ctx.app.db.insert(batches).values({ id: batchId, runId, seq: 1, label: 'Batch-1-test' });
    const leads = await seedContacts(ctx.app, 10);
    await ctx.pool.query(`insert into batch_members (batch_id, contact_id, phone_e164, name, email) select $1, id, phone_e164, name, email from contacts`, [batchId]);
    await ctx.pool.query(`update contacts set suppressed_at = now() where id = $1`, [leads[0]!.id]);
    await ctx.pool.query(`insert into suppressions (id, phone_e164, source) values ($1, $2, 'manual')`, [newId(), leads[1]!.phoneE164]);
    const payload = { name: 'API Camp', connectionName: conn.name, templateName: 'hello_lead', ...VALID_PARAMS, batchLabel: 'Batch-1-test', submit: true };
    const r1 = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: { ...key.headers, 'idempotency-key': 'abc-1' }, payload });
    expect(r1.statusCode, r1.body).toBe(201);
    const r2 = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: { ...key.headers, 'idempotency-key': 'abc-1' }, payload });
    expect(r2.json().id).toBe(r1.json().id);
    expect(r1.json().audienceType).toBe('batch');
    expect(r1.json().source).toBe('api');
    await runEngine(r1.json().id);
    const done = await getCampaign(r1.json().id);
    expect(done.stats).toMatchObject({ total: 10, sent: 8, skipped: 2 });
    const cms = await q<{ sent: number }>(ctx.app, `select sent from contact_message_stats where contact_id = $1`, [leads[5]!.id]);
    expect(cms[0]!.sent).toBe(1);
    const noScope = await seedApiKey(ctx.app, ['contacts:read']);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: noScope.headers, payload })).statusCode).toBe(403);
  });

  it('all_fresh audience reserves leads and records campaign_send usage', async () => {
    await seedContacts(ctx.app, 30);
    const c = await createCampaign({ submit: true, audience: { type: 'all_fresh', count: 12 } });
    await runEngine(c.id);
    expect((await getCampaign(c.id)).stats).toMatchObject({ total: 12, sent: 12 });
    const [u] = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where kind = 'campaign_send' and campaign_id = $1`, [c.id]);
    expect(u!.n).toBe(12);
    const [f] = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where last_wa_export_at is null`);
    expect(f!.n).toBe(18);
    const fc = await ctx.app.inject({ method: 'GET', url: '/v1/fresh-count', headers: H });
    expect(fc.json()).toEqual({ estimate: 18, exact: true });
  });

  it('audience definition resolves the same way a preview counts it', async () => {
    await seedContacts(ctx.app, 30);
    await ctx.pool.query(`update contacts set lead_source = 'RDH-Organic' where phone_e164 between $1 and $2`, [phone(0), phone(9)]);
    await ctx.pool.query(`update contacts set suppressed_at = now() where phone_e164 = $1`, [phone(3)]);
    const audience = { include: { leadSources: ['RDH-Organic'] }, limit: 20, order: 'newest_first' as const };

    const pv = await ctx.app.inject({ method: 'POST', url: '/v1/audience/preview', headers: H, payload: { audience } });
    expect(pv.json()).toMatchObject({ total: 9, selected: 9 });

    const c = await createCampaign({ submit: true, audience: { type: 'audience', audience } });
    await runEngine(c.id);
    expect((await getCampaign(c.id)).stats).toMatchObject({ total: 9, sent: 9 });
    const [u] = await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_campaign_usage where kind = 'campaign_send' and campaign_id = $1`, [c.id]);
    expect(u!.n).toBe(9);
    const first = await q<{ phone_e164: string }>(ctx.app, `select phone_e164 from campaign_recipients where campaign_id = $1 order by id limit 1`, [c.id]);
    expect(first[0]!.phone_e164).toBe(phone(9));
  });

  it('rejects an audience definition that names an unknown filter field', async () => {
    const r = await ctx.app.inject({
      method: 'POST', url: '/v1/campaigns', headers: H,
      payload: { name: 'Bad audience', connectionId: conn.id, templateId, ...VALID_PARAMS, audience: { type: 'audience', audience: { include: { filter: { where: { field: 'nope', op: 'eq', value: 1 } } } } } },
    });
    expect(r.statusCode).toBe(400);
  });
});
