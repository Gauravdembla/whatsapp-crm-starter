import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { webhookDeliveries, webhookSubscriptions } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { loginAs, bearer, fakeFetch, restoreFetch, json, type CapturedRequest } from './platform-helpers.js';
import { emitEvent } from '../src/lib/events.js';
import { signWebhook } from '../src/lib/webhooks.js';
import { fanoutEvent, deliverWebhook } from '../src/jobs/events.js';

describe('events outbox and webhooks', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let admin: string;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  beforeEach(async () => { await truncateAll(ctx.pool); admin = await loginAs(ctx.app, 'admin'); });
  afterEach(restoreFetch);

  const createSub = async (events: string[] = ['contact.created'], extra: Record<string, unknown> = {}) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: bearer(admin), payload: { name: 'n8n', url: 'https://hooks.example.test/aoe', events, ...extra } });
    expect(r.statusCode).toBe(201);
    return r.json() as { id: string; secret: string };
  };
  const fanoutJobs = async (eventId: string) =>
    Number((await ctx.app.db.execute(sql`select count(*)::int as n from pgboss.job where name = 'events.fanout' and data->>'eventId' = ${eventId}`)).rows[0]!['n']);

  it('emitEvent inside a transaction enqueues only on commit', async () => {
    const committed = await ctx.app.db.transaction((tx) => emitEvent(ctx.app, tx, { type: 'contact.created', aggregateType: 'contact', aggregateId: 'c1', payload: { id: 'c1' } }));
    expect(await fanoutJobs(committed)).toBe(1);
    let rolledBack = '';
    await ctx.app.db.transaction(async (tx) => {
      rolledBack = await emitEvent(ctx.app, tx, { type: 'contact.created', payload: { id: 'c2' } });
      throw new Error('boom');
    }).catch(() => {});
    expect(await fanoutJobs(rolledBack)).toBe(0);
    const log = await ctx.app.inject({ method: 'GET', url: '/v1/events?type=contact.created', headers: bearer(admin) });
    expect(log.json().data.map((e: { eventId: string }) => e.eventId)).toEqual([committed]);
  });

  it('create returns the secret once; fanout + deliver signs the payload; test ping works', async () => {
    const sub = await createSub(['contact.created', 'webinar.current_changed'], { headers: { 'X-Custom': 'yes' } });
    expect(sub.secret.startsWith('whsec_')).toBe(true);
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/webhook-subscriptions', headers: bearer(admin) });
    expect(list.json()[0].secret).toBeUndefined();
    expect(list.json()[0].secretEnc).toBeUndefined();

    const calls = fakeFetch(() => json(200, { ok: true }));
    const eventId = await emitEvent(ctx.app, ctx.app.db, { type: 'contact.created', aggregateType: 'contact', aggregateId: 'c1', payload: { id: 'c1', name: 'Ada' } });
    await emitEvent(ctx.app, ctx.app.db, { type: 'contact.deleted', payload: { id: 'c1' } });
    const ids = await fanoutEvent(ctx.app, eventId);
    expect(ids.length).toBe(1);
    await deliverWebhook(ctx.app, ids[0]!);
    expect(calls.length).toBe(1);
    const req = calls[0]!;
    expect(req.url).toBe('https://hooks.example.test/aoe');
    expect(req.headers['X-AOE-Event']).toBe('contact.created');
    expect(req.headers['X-AOE-Delivery']).toBe(ids[0]);
    expect(req.headers['X-Custom']).toBe('yes');
    expect(req.headers['X-AOE-Signature']).toBe(signWebhook(sub.secret, req.headers['X-AOE-Timestamp']!, req.body));
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ id: eventId, type: 'contact.created', data: { id: 'c1', name: 'Ada' } });
    expect(typeof body.occurredAt).toBe('string');

    const [d] = await ctx.app.db.select().from(webhookDeliveries);
    expect(d!.status).toBe('success'); expect(d!.attempts).toBe(1); expect(d!.responseStatus).toBe(200); expect(d!.deliveredAt).not.toBeNull();
    const [s] = await ctx.app.db.select().from(webhookSubscriptions);
    expect(s!.lastSuccessAt).not.toBeNull(); expect(s!.consecutiveFailures).toBe(0);

    const ping = await ctx.app.inject({ method: 'POST', url: `/v1/webhook-subscriptions/${sub.id}/test`, headers: bearer(admin) });
    expect(ping.json()).toMatchObject({ ok: true, status: 200 });
    expect(calls[1]!.headers['X-AOE-Event']).toBe('ping');

    const dl = await ctx.app.inject({ method: 'GET', url: `/v1/webhook-subscriptions/${sub.id}/deliveries`, headers: bearer(admin) });
    expect(dl.json().data.length).toBe(1);
    expect(dl.json().data[0].payload.type).toBe('contact.created');
  });

  it('retries on the schedule, goes dead after six attempts, redeliver resets', async () => {
    const sub = await createSub();
    fakeFetch(() => json(503, 'nope'));
    const eventId = await emitEvent(ctx.app, ctx.app.db, { type: 'contact.created', payload: { id: 'c1' } });
    const [id] = await fanoutEvent(ctx.app, eventId);
    const now = new Date('2026-09-21T10:00:00Z');
    const expectedMin = [1, 5, 30, 120, 720];
    for (let i = 0; i < 5; i++) {
      await deliverWebhook(ctx.app, id!, now);
      const [d] = await ctx.app.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id!));
      expect(d!.status).toBe('failed'); expect(d!.attempts).toBe(i + 1); expect(d!.responseStatus).toBe(503); expect(d!.lastError).toBe('HTTP 503');
      expect(d!.nextAttemptAt!.getTime()).toBe(now.getTime() + expectedMin[i]! * 60_000);
    }
    await deliverWebhook(ctx.app, id!, now);
    const [dead] = await ctx.app.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id!));
    expect(dead!.status).toBe('dead'); expect(dead!.attempts).toBe(6); expect(dead!.nextAttemptAt).toBeNull();
    await deliverWebhook(ctx.app, id!, now);
    expect((await ctx.app.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id!)))[0]!.attempts).toBe(6);
    const [s] = await ctx.app.db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.id, sub.id));
    expect(s!.consecutiveFailures).toBe(6); expect(s!.isEnabled).toBe(true);

    const redo = await ctx.app.inject({ method: 'POST', url: `/v1/webhook-deliveries/${id}/redeliver`, headers: bearer(admin) });
    expect(redo.statusCode).toBe(202);
    expect(redo.json()).toMatchObject({ status: 'pending', attempts: 0 });
    fakeFetch(() => new Response(null, { status: 204 }));
    await deliverWebhook(ctx.app, id!);
    expect((await ctx.app.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id!)))[0]!.status).toBe('success');
    expect((await ctx.app.db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.id, sub.id)))[0]!.consecutiveFailures).toBe(0);
  });

  it('network errors count as failures; 20 consecutive failures auto-disable; re-enable resets', async () => {
    const sub = await createSub();
    fakeFetch(() => { throw new TypeError('fetch failed'); });
    await ctx.app.db.update(webhookSubscriptions).set({ consecutiveFailures: 19 }).where(eq(webhookSubscriptions.id, sub.id));
    const eventId = await emitEvent(ctx.app, ctx.app.db, { type: 'contact.created', payload: {} });
    const [id] = await fanoutEvent(ctx.app, eventId);
    await deliverWebhook(ctx.app, id!);
    const [d] = await ctx.app.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id!));
    expect(d!.status).toBe('failed'); expect(d!.lastError).toBe('fetch failed'); expect(d!.responseStatus).toBeNull();
    const [s] = await ctx.app.db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.id, sub.id));
    expect(s!.isEnabled).toBe(false); expect(s!.consecutiveFailures).toBe(20);
    expect((await fanoutEvent(ctx.app, await emitEvent(ctx.app, ctx.app.db, { type: 'contact.created', payload: {} }))).length).toBe(0);
    const re = await ctx.app.inject({ method: 'PATCH', url: `/v1/webhook-subscriptions/${sub.id}`, headers: bearer(admin), payload: { isEnabled: true } });
    expect(re.json()).toMatchObject({ isEnabled: true, consecutiveFailures: 0 });
  });

  it('roles, catalogue, validation and delete', async () => {
    const mgr = await loginAs(ctx.app, 'manager');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: bearer(mgr), payload: { name: 'x', url: 'https://x.test', events: ['contact.created'] } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/webhook-subscriptions', headers: bearer(mgr) })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/events', headers: bearer(mgr) })).statusCode).toBe(403);
    const cat = await ctx.app.inject({ method: 'GET', url: '/v1/events/catalogue', headers: bearer(mgr) });
    expect(cat.json().events.map((e: { type: string }) => e.type)).toContain('webinar.current_changed');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: bearer(admin), payload: { name: 'x', url: 'ftp://x', events: ['contact.created'] } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: bearer(admin), payload: { name: 'x', url: 'https://x.test', events: ['nope'] } })).statusCode).toBe(400);
    const sub = await createSub();
    expect((await ctx.app.inject({ method: 'DELETE', url: `/v1/webhook-subscriptions/${sub.id}`, headers: bearer(admin) })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/webhook-subscriptions/${sub.id}/deliveries`, headers: bearer(admin) })).statusCode).toBe(404);
    const calls: CapturedRequest[] = fakeFetch(() => json(200, {}));
    expect(calls.length).toBe(0);
  });
});
