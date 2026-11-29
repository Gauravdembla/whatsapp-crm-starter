import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { makeApp, truncateAll } from './helpers.js';
import { api, seedAuth, seedCustomFields, type Api } from './contacts-helpers.js';
import { phone, q, runJob, seedContacts } from './messaging-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { runBulkOp } from '../src/jobs/contacts-bulk-op.js';

describe('contacts bulk operations', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let t: Awaited<ReturnType<typeof seedAuth>>;
  let admin: Api;
  let manager: Api;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    t = await seedAuth(ctx.app);
    await seedCustomFields(ctx.app);
    admin = api(ctx.app, { bearer: t.admin });
    manager = api(ctx.app, { bearer: t.manager });
    ctx.app.config.ACTIVITY_BULK_THRESHOLD = 100_000;
  });

  const job = async (id: string) => (await q<{ status: string; processed: number; total: number | null; result: Record<string, unknown> | null; error: string | null }>(ctx.app, `select status, processed, total, result, error from jobs where id = $1`, [id]))[0]!;
  const auditRows = (jobId: string) => q<{ action: string; actor_id: string; changes: Record<string, unknown> }>(ctx.app, `select action, actor_id, changes from audit_log where job_id = $1`, [jobId]);
  const events = (type: string) => q<{ payload: Record<string, unknown> }>(ctx.app, `select payload from domain_events where type = $1 order by event_id`, [type]);
  const enqueue = async (who: Api, op: string, body: Record<string, unknown>) => {
    const r = await who.post(`/v1/contacts/bulk/${op}`, body);
    expect(r.statusCode, r.body).toBe(202);
    return r.json() as { jobId: string; estimatedTotal: number | null };
  };
  const ids = async (n: number) => (await q<{ id: string }>(ctx.app, `select id from contacts where deleted_at is null order by created_at, id limit $1`, [n])).map(r => r.id);

  it('requires admin/manager or an API key with contacts:bulk; validates the target', async () => {
    await seedContacts(ctx.app, 3);
    const target = { ids: await ids(2) };
    expect((await api(ctx.app, { bearer: t.agent }).post('/v1/contacts/bulk/tag', { target, tags: ['x'] })).statusCode).toBe(403);
    expect((await api(ctx.app, { apiKey: await t.apiKey(['contacts:write']) }).post('/v1/contacts/bulk/tag', { target, tags: ['x'] })).statusCode).toBe(403);
    expect((await api(ctx.app, null).post('/v1/contacts/bulk/tag', { target, tags: ['x'] })).statusCode).toBe(401);
    const key = api(ctx.app, { apiKey: await t.apiKey(['contacts:bulk']) });
    expect((await key.post('/v1/contacts/bulk/tag', { target, tags: ['x'] })).statusCode).toBe(202);
    expect((await manager.post('/v1/contacts/bulk/tag', { target: { where: { field: 'nope', op: 'eq', value: 1 } }, tags: ['x'] })).statusCode).toBe(400);
    expect((await manager.post('/v1/contacts/bulk/tag', { target: { ids: [] }, tags: ['x'] })).statusCode).toBe(400);
    expect((await manager.post('/v1/contacts/bulk/edit', { target, set: {} })).statusCode).toBe(400);
    const unknownCf = await manager.post('/v1/contacts/bulk/edit', { target, set: { customFields: { nope: 1 } } });
    expect(unknownCf.statusCode).toBe(400);
    expect(unknownCf.json().detail).toMatch(/Unknown custom field/);
  });

  it('tag by ids: applies tags, writes activities, one audit row, one batched event, and tracks progress; remove mode reverses it', async () => {
    await seedContacts(ctx.app, 20);
    const target = { ids: await ids(12) };
    const { jobId, estimatedTotal } = await enqueue(manager, 'tag', { target, tags: ['Webinar Sep', 'VIP'] });
    expect(estimatedTotal).toBe(12);
    expect((await job(jobId)).status).toBe('queued');
    await runJob(ctx.app, QUEUES.contactsBulkOp, { jobId, op: 'tag', target, tags: ['Webinar Sep', 'VIP'], mode: 'add', actor: { kind: 'user', id: t.adminId, role: 'manager', email: 'manager@aoe.test' } });
    expect(await job(jobId)).toMatchObject({ status: 'succeeded', processed: 12, total: 12, result: { processed: 12, changed: 12, cancelled: false } });
    const tagged = await q<{ n: number; tags: number }>(ctx.app, `select count(distinct contact_id)::int as n, count(*)::int as tags from contact_tags`);
    expect(tagged[0]).toEqual({ n: 12, tags: 24 });
    const acts = await q<{ type: string; title: string; n: number }>(ctx.app, `select type, title, count(*)::int as n from activities group by 1, 2 order by 2`);
    expect(acts).toEqual([{ type: 'tag_added', title: 'Tag added: VIP', n: 12 }, { type: 'tag_added', title: 'Tag added: Webinar Sep', n: 12 }]);
    const au = await auditRows(jobId);
    expect(au).toHaveLength(1);
    expect(au[0]).toMatchObject({ action: 'contacts.bulk.tag', actor_id: t.adminId, changes: { target: { ids: 12 }, tags: ['Webinar Sep', 'VIP'], processed: 12, changed: 12, cancelled: false } });
    const ev = await events('contact.tag_applied');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ count: 12, tags: [{ name: 'Webinar Sep' }, { name: 'VIP' }] });
    expect((ev[0]!.payload['contactIds'] as string[]).length).toBe(12);

    const rm = await enqueue(admin, 'tag', { target: { where: { field: 'tags', op: 'has_any', value: ['vip'] } }, tags: ['VIP'], mode: 'remove' });
    await runJob(ctx.app, QUEUES.contactsBulkOp, { jobId: rm.jobId, op: 'tag', target: { where: { field: 'tags', op: 'has_any', value: ['vip'] } }, tags: ['VIP'], mode: 'remove', actor: null });
    expect((await job(rm.jobId)).result).toMatchObject({ processed: 12, changed: 12 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_tags`))[0]!.n).toBe(12);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from activities where type = 'tag_removed'`))[0]!.n).toBe(12);
    expect(await events('contact.tag_removed')).toHaveLength(1);
  });

  it('edit by where: promoted columns, jsonb merge/remove, lifecycle; activities skipped above the threshold', async () => {
    await seedContacts(ctx.app, 10);
    await ctx.pool.query(`update contacts set attributes = '{"webinar_tag":"old","keep":"yes"}'::jsonb, city = 'Pune' where phone_e164 in ($1, $2)`, [phone(0), phone(1)]);
    const where = { field: 'phone', op: 'in' as const, value: [phone(0), phone(1), phone(2)] };
    const set = { lifecycle: 'webinar_lead', name: 'Renamed', customFields: { 'Lead Source': 'facebook', city: null, webinar_tag: '21Sep', lead_creation_month: 'Sep-2026' } };
    const { jobId } = await enqueue(admin, 'edit', { target: { where }, set });
    await runBulkOp(ctx.app, { jobId, op: 'edit', target: { where }, set: { ...set, lifecycle: 'webinar_lead' }, actor: { kind: 'user', id: t.adminId, role: 'admin', email: 'admin@aoe.test' } });
    expect(await job(jobId)).toMatchObject({ status: 'succeeded', processed: 3, result: { changed: 3 } });
    const rows = await q<{ lifecycle: string; name: string; lead_source: string; city: string | null; attributes: Record<string, unknown> }>(ctx.app, `select lifecycle, name, lead_source, city, attributes from contacts where phone_e164 = any($1) order by phone_e164`, [[phone(0), phone(2)]]);
    expect(rows[0]).toEqual({ lifecycle: 'webinar_lead', name: 'Renamed', lead_source: 'facebook', city: null, attributes: { webinar_tag: '21Sep', keep: 'yes', lead_creation_month: 'Sep-2026' } });
    expect(rows[1]).toEqual({ lifecycle: 'webinar_lead', name: 'Renamed', lead_source: 'facebook', city: null, attributes: { webinar_tag: '21Sep', lead_creation_month: 'Sep-2026' } });
    expect((await q<{ lifecycle: string }>(ctx.app, `select lifecycle from contacts where phone_e164 = $1`, [phone(5)]))[0]!.lifecycle).toBe('lead');
    const acts = await q<{ title: string; data: Record<string, unknown> }>(ctx.app, `select title, data from activities where type = 'field_changed'`);
    expect(acts).toHaveLength(3);
    expect(acts[0]).toMatchObject({ title: 'Bulk edit: lifecycle, name, cf.Lead Source, cf.city, cf.webinar_tag, cf.lead_creation_month', data: { bulk: true, fields: expect.arrayContaining(['cf.city']) } });
    expect(await events('contact.updated')).toHaveLength(1);
    expect(await events('contact.lifecycle_changed')).toHaveLength(1);

    ctx.app.config.ACTIVITY_BULK_THRESHOLD = 2;
    const big = await enqueue(admin, 'edit', { target: { ids: await ids(5) }, set: { name: 'No activity' } });
    await runBulkOp(ctx.app, { jobId: big.jobId, op: 'edit', target: { ids: await ids(5) }, set: { name: 'No activity' }, actor: null });
    expect((await job(big.jobId)).result).toMatchObject({ changed: 5 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from activities where type = 'field_changed'`))[0]!.n).toBe(3);
    expect((await auditRows(big.jobId))[0]!.changes).toMatchObject({ withActivities: false, set: { name: 'No activity' } });
  });

  it('lifecycle by where only touches rows that change; delete soft-deletes; suppress writes one suppression per identity', async () => {
    await seedContacts(ctx.app, 8);
    await ctx.pool.query(`update contacts set lifecycle = 'customer' where phone_e164 = $1`, [phone(0)]);
    const where = { field: 'lifecycle', op: 'in' as const, value: ['lead', 'customer'] };
    const lc = await enqueue(manager, 'lifecycle', { target: { where }, lifecycle: 'customer' });
    await runBulkOp(ctx.app, { jobId: lc.jobId, op: 'lifecycle', target: { where }, lifecycle: 'customer', actor: null });
    expect((await job(lc.jobId)).result).toMatchObject({ processed: 8, changed: 7 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where lifecycle = 'customer'`))[0]!.n).toBe(8);
    const acts = await q<{ title: string; n: number }>(ctx.app, `select title, count(*)::int as n from activities where type = 'lifecycle_changed' group by 1`);
    expect(acts).toEqual([{ title: 'Lifecycle: lead → customer', n: 7 }]);
    expect((await events('contact.lifecycle_changed'))[0]!.payload).toMatchObject({ count: 7, after: 'customer' });

    const delIds = await ids(3);
    const del = await enqueue(manager, 'delete', { target: { ids: delIds } });
    await runBulkOp(ctx.app, { jobId: del.jobId, op: 'delete', target: { ids: delIds }, actor: null });
    expect((await job(del.jobId)).result).toMatchObject({ processed: 3, changed: 3 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where deleted_at is not null`))[0]!.n).toBe(3);
    expect((await admin.get(`/v1/contacts/${delIds[0]}`)).json().deletedAt).not.toBeNull();
    expect((await events('contact.deleted'))[0]!.payload).toMatchObject({ contactIds: expect.arrayContaining(delIds), count: 3 });
    const again = await enqueue(manager, 'delete', { target: { ids: delIds } });
    await runBulkOp(ctx.app, { jobId: again.jobId, op: 'delete', target: { ids: delIds }, actor: null });
    expect((await job(again.jobId)).result).toMatchObject({ processed: 0, changed: 0 });

    await admin.post('/v1/suppressions', { phone: phone(4) });
    const live = await ids(5);
    const sup = await enqueue(admin, 'suppress', { target: { ids: live }, reason: 'bounced' });
    await runBulkOp(ctx.app, { jobId: sup.jobId, op: 'suppress', target: { ids: live }, reason: 'bounced', actor: { kind: 'api_key', id: t.adminId, name: 'k', scopes: ['all'], rateLimitPerMin: 600 } });
    expect((await job(sup.jobId)).result).toMatchObject({ processed: 5, changed: 4 });
    const supRows = await q<{ phones: number; emails: number; bulk: number }>(ctx.app, `select count(phone_e164)::int as phones, count(email)::int as emails, count(*) filter (where source = 'bulk')::int as bulk from suppressions`);
    expect(supRows[0]).toEqual({ phones: 5, emails: 5, bulk: 9 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contacts where suppressed_at is not null`))[0]!.n).toBe(5);
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from activities where type = 'suppressed' and description = 'bounced'`))[0]!.n).toBe(4);
    expect((await q<{ actor: string }>(ctx.app, `select created_by_actor as actor from suppressions where source = 'bulk' limit 1`))[0]!.actor).toBe('api_key');
    expect((await admin.post('/v1/contacts', { phone: phone(5) })).statusCode).toBe(409);
  });

  it('cancellation stops after the current 5k chunk and leaves the job cancelled', async () => {
    await seedContacts(ctx.app, 6_000);
    const target = { where: { field: 'lifecycle', op: 'eq' as const, value: 'lead' } };
    const { jobId, estimatedTotal } = await enqueue(admin, 'tag', { target, tags: ['Cancelled run'] });
    expect(estimatedTotal).toBeGreaterThan(0);
    await ctx.pool.query(`create or replace function cancel_test_job() returns trigger language plpgsql as $$ begin update jobs set status = 'cancelled' where id = '${jobId}'; return null; end $$`);
    await ctx.pool.query(`create trigger cancel_after_chunk after insert on contact_tags for each statement execute function cancel_test_job()`);
    try {
      const r = await runBulkOp(ctx.app, { jobId, op: 'tag', target, tags: ['Cancelled run'], mode: 'add', actor: null });
      expect(r).toEqual({ processed: 5_000, changed: 5_000, cancelled: true });
    } finally {
      await ctx.pool.query(`drop trigger cancel_after_chunk on contact_tags`);
    }
    expect(await job(jobId)).toMatchObject({ status: 'cancelled', processed: 5_000 });
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from contact_tags`))[0]!.n).toBe(5_000);
    expect((await auditRows(jobId))[0]!.changes).toMatchObject({ cancelled: true, processed: 5_000 });
    const cancelledEarly = await enqueue(admin, 'tag', { target, tags: ['Never'] });
    expect((await admin.post(`/v1/jobs/${cancelledEarly.jobId}/cancel`)).statusCode).toBe(200);
    expect(await runBulkOp(ctx.app, { jobId: cancelledEarly.jobId, op: 'tag', target, tags: ['Never'], mode: 'add', actor: null })).toBeNull();
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from tags where name = 'Never'`))[0]!.n).toBe(0);
  });

  it('where-targeted delete above 100k estimated rows needs an admin', async () => {
    await seedContacts(ctx.app, 50);
    // fake a huge table: without column stats the planner applies default selectivities (deleted_at is null → 0.005, >= → 1/3), so 1e8 rows estimate to ~166k
    await ctx.pool.query(`update pg_class set reltuples = 100000000, relpages = greatest(1, pg_relation_size('contacts') / 8192) where relname = 'contacts'`);
    await ctx.pool.query(`delete from pg_statistic where starelid = 'contacts'::regclass`);
    const target = { where: { field: 'created_at', op: 'gte' as const, value: '2000-01-01T00:00:00Z' } };
    const r = await manager.post('/v1/contacts/bulk/delete', { target });
    expect(r.statusCode, r.body).toBe(403);
    expect(r.json().detail).toMatch(/requires an admin/);
    expect((await admin.post('/v1/contacts/bulk/delete', { target })).statusCode).toBe(202);
    expect((await manager.post('/v1/contacts/bulk/lifecycle', { target, lifecycle: 'customer' })).statusCode).toBe(202);
    await ctx.pool.query('analyze contacts');
  });
});
