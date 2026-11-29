import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { webhookDeliveries } from '@aoe/db';
import { makeApp, truncateAll } from './helpers.js';
import { createConnection, fakeProvider, insertTemplate, phone, q, runJob, seedAdmin, seedContacts, VALID_PARAMS } from './messaging-helpers.js';
import { fakeFetch, json, restoreFetch } from './platform-helpers.js';
import { QUEUES } from '../src/plugins/boss.js';
import { pumpConnection } from '../src/jobs/connection-pump.js';
import { processInboxPayload } from '../src/modules/meta-webhooks/process.js';
import { flushMessageEvents } from '../src/jobs/message-events.js';
import { resetMessageSubscriberCache, spoolMessageEvents, type MessageEventSeed } from '../src/lib/message-events.js';
import { deliverWebhook } from '../src/jobs/events.js';

const MESSAGE_EVENTS = ['message.sent', 'message.delivered', 'message.read', 'message.failed', 'message.replied'];

type MetaError = { code?: number; title?: string; message?: string; error_data?: { details?: string } };
type MetaStatus = { id: string; status: string; timestamp?: string; recipient_id?: string; errors?: MetaError[] };
type MetaMessage = { id: string; from: string; timestamp?: string; type?: string; text?: { body?: string } };

describe('per-message webhook events', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let H: Record<string, string>;
  let conn: { id: string; name: string };
  let phoneNumberId: string;
  let campaignId: string;
  let recipients: { id: number; phone_e164: string; wamid: string }[];

  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  afterEach(restoreFetch);
  beforeEach(async () => {
    await truncateAll(ctx.pool);
    resetMessageSubscriberCache(ctx.app);
    fakeProvider();
    H = (await seedAdmin(ctx.app)).headers;
    phoneNumberId = 'pn-events-1';
    conn = await createConnection(ctx.app, H, 'Sender E', phoneNumberId);
    const templateId = await insertTemplate(ctx.app, conn.id);
    await seedContacts(ctx.app, 6);
    const c = await ctx.app.inject({ method: 'POST', url: '/v1/campaigns', headers: H, payload: { name: 'Event Camp', connectionId: conn.id, templateId, ...VALID_PARAMS, audience: { type: 'phones', phones: [0, 1, 2, 3].map((i) => ({ phone: phone(i) })) }, submit: true } });
    campaignId = c.json().id;
    await runJob(ctx.app, QUEUES.campaignStart, { campaignId });
    await runJob(ctx.app, QUEUES.campaignMaterialize, { campaignId });
    await pumpConnection(ctx.app, conn.id);
    recipients = (await q<{ id: string; phone_e164: string; wamid: string }>(ctx.app, `select id, phone_e164, wamid from campaign_recipients order by id`))
      .map((r) => ({ ...r, id: Number(r.id) }));
  });

  const subscribe = async (events: string[]) => {
    const r = await ctx.app.inject({ method: 'POST', url: '/v1/webhook-subscriptions', headers: H, payload: { name: 'webhook.site', url: 'https://webhook.site/aoe', events } });
    expect(r.statusCode, r.body).toBe(201);
    resetMessageSubscriberCache(ctx.app);
    return r.json() as { id: string; secret: string };
  };
  const statusPayload = (statuses: MetaStatus[], messages: MetaMessage[] = []) => ({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, statuses, messages } }] }],
  });
  const spoolCount = async () => Number((await q<{ n: number }>(ctx.app, `select count(*)::int as n from message_event_outbox`))[0]!.n);
  const deliveries = () => ctx.app.db.select().from(webhookDeliveries);

  it('spools nothing at all when no subscription wants message events', async () => {
    await subscribe(['contact.created']);
    const ts = String(Math.floor(Date.now() / 1000));
    const s = await processInboxPayload(ctx.app, statusPayload(recipients.slice(0, 2).map((r) => ({ id: r.wamid, status: 'delivered', timestamp: ts }))));
    expect(s.updated).toBe(2);
    expect(s.events).toBe(0);
    expect(await spoolCount()).toBe(0);
  });

  it('emits one event per real status change, respects the monotonic rank, and carries full context', async () => {
    await subscribe(MESSAGE_EVENTS);
    const ts = String(Math.floor(Date.now() / 1000));
    const [r0, r1] = recipients;
    await ctx.app.inject({ method: 'POST', url: `/v1/contacts/${(await q<{ id: string }>(ctx.app, `select id from contacts where phone_e164 = $1`, [r0!.phone_e164]))[0]!.id}/tags`, headers: H, payload: { tags: ['VIP'] } });

    await processInboxPayload(ctx.app, statusPayload([{ id: r0!.wamid, status: 'read', timestamp: ts }]));
    // 'delivered' after 'read' must not regress the recipient and must not emit
    await processInboxPayload(ctx.app, statusPayload([{ id: r0!.wamid, status: 'delivered', timestamp: ts }]));
    await processInboxPayload(ctx.app, statusPayload([{ id: r1!.wamid, status: 'failed', timestamp: ts, errors: [{ code: 131026, title: 'Message undeliverable', message: 'Message Undeliverable.', error_data: { details: 'Not on WhatsApp' } }] }]));
    expect(await spoolCount()).toBe(2);

    const calls = fakeFetch(() => json(200, { ok: true }));
    await flushMessageEvents(ctx.app);
    expect(await spoolCount()).toBe(0);
    const ds = await deliveries();
    expect(ds.map((d) => d.eventType).sort()).toEqual(['message.failed', 'message.read']);
    for (const d of ds) await deliverWebhook(ctx.app, d.id);
    expect(calls.length).toBe(2);

    const read = JSON.parse(calls.find((c) => c.headers['X-AOE-Event'] === 'message.read')!.body) as { type: string; data: { batch: boolean; count: number; events: Record<string, never>[] } };
    expect(read).toMatchObject({ type: 'message.read', data: { batch: true, count: 1 } });
    const ev = read.data.events[0] as unknown as Record<string, unknown>;
    expect(ev).toMatchObject({ messageId: r0!.wamid, status: 'read', campaign: { id: campaignId, name: 'Event Camp' }, connection: { id: conn.id, name: 'Sender E', provider: 'meta_cloud' } });
    expect(ev['contact']).toMatchObject({ phone: r0!.phone_e164, lifecycle: 'lead', tags: ['VIP'] });
    expect(typeof ev['occurredAt']).toBe('string');

    const failed = JSON.parse(calls.find((c) => c.headers['X-AOE-Event'] === 'message.failed')!.body) as { data: { events: Record<string, unknown>[] } };
    expect(failed.data.events[0]).toMatchObject({ status: 'failed', errorCode: 131026, errorTitle: 'Message undeliverable', errorDetail: 'Message Undeliverable. — Not on WhatsApp' });
  });

  it('emits message.replied with the inbound text and type', async () => {
    await subscribe(['message.replied']);
    const ts = String(Math.floor(Date.now() / 1000));
    await processInboxPayload(ctx.app, statusPayload([], [{ from: phone(2).slice(1), id: 'wamid.in.9', timestamp: ts, type: 'text', text: { body: 'Tell me more' } }]));
    expect(await spoolCount()).toBe(1);
    const calls = fakeFetch(() => json(200, {}));
    await flushMessageEvents(ctx.app);
    const [d] = await deliveries();
    await deliverWebhook(ctx.app, d!.id);
    const body = JSON.parse(calls[0]!.body) as { type: string; data: { events: Record<string, unknown>[] } };
    expect(body.type).toBe('message.replied');
    expect(body.data.events[0]).toMatchObject({ messageId: 'wamid.in.9', status: 'replied', text: 'Tell me more', type: 'text', campaign: null, connection: { id: conn.id } });
    expect(body.data.events[0]!['contact']).toMatchObject({ phone: phone(2) });
  });

  it('keeps a 5,000-event burst bounded: batches of N, one delivery each, one flush job', async () => {
    await subscribe(['message.delivered', 'message.read']);
    const BURST = 5_000;
    const size = ctx.app.config.MESSAGE_EVENT_BATCH_SIZE;
    const now = new Date();
    const seeds: MessageEventSeed[] = Array.from({ length: BURST }, (_, i) => {
      const r = recipients[i % recipients.length]!;
      return { type: i % 2 ? 'message.delivered' : 'message.read', wamid: `${r.wamid}.${i}`, status: i % 2 ? 'delivered' : 'read', occurredAt: now, recipientId: r.id };
    });
    for (let i = 0; i < BURST; i += 500) await spoolMessageEvents(ctx.app, ctx.app.db, seeds.slice(i, i + 500));
    expect(await spoolCount()).toBe(BURST);

    // 10 spool calls asked for a flush; the `short` singleton policy collapses them into one job.
    const flushJobs = await q<{ n: number }>(ctx.app, `select count(*)::int as n from pgboss.job where name = $1 and state = 'created'`, [QUEUES.messageEventsFlush]);
    expect(flushJobs[0]!.n).toBe(1);

    const summary = await flushMessageEvents(ctx.app);
    expect(await spoolCount()).toBe(0);
    expect(summary.events).toBe(BURST);

    const ds = await deliveries();
    // One subscriber, two event types: ceil(2500/size) deliveries each — 50 in total at the default 100.
    expect(ds.length).toBe(summary.deliveries);
    expect(ds.length).toBe(Math.ceil(BURST / 2 / size) * 2);
    expect(ds.length).toBeLessThanOrEqual(BURST / 50);
    const payloads = ds.map((d) => d.payload as unknown as { data: { count: number; events: unknown[] } });
    expect(payloads.every((p) => p.data.events.length <= size && p.data.count === p.data.events.length)).toBe(true);
    expect(payloads.reduce((n, p) => n + p.data.count, 0)).toBe(BURST);
    const deliverJobs = await q<{ n: number }>(ctx.app, `select count(*)::int as n from pgboss.job where name = $1 and data->>'deliveryId' = any($2)`, [QUEUES.eventsDeliver, ds.map((d) => d.id)]);
    expect(deliverJobs[0]!.n).toBe(ds.length);
    // The per-event outbox was never touched: 5,000 message events created zero domain_events rows.
    expect((await q<{ n: number }>(ctx.app, `select count(*)::int as n from domain_events`))[0]!.n).toBe(0);
  }, 60_000);

  it('a second subscriber doubles the deliveries, a disabled one gets none', async () => {
    await subscribe(['message.delivered']);
    const second = await subscribe(['message.delivered']);
    const third = await subscribe(['message.delivered']);
    await ctx.app.inject({ method: 'PATCH', url: `/v1/webhook-subscriptions/${third.id}`, headers: H, payload: { isEnabled: false } });
    resetMessageSubscriberCache(ctx.app);
    const seeds: MessageEventSeed[] = recipients.map((r) => ({ type: 'message.delivered' as const, wamid: r.wamid, status: 'delivered', occurredAt: new Date(), recipientId: r.id }));
    await spoolMessageEvents(ctx.app, ctx.app.db, seeds);
    await flushMessageEvents(ctx.app);
    const ds = await deliveries();
    expect(ds.length).toBe(2);
    expect(new Set(ds.map((d) => d.subscriptionId)).has(third.id)).toBe(false);
    expect(new Set(ds.map((d) => d.eventId)).size).toBe(1);
    expect(ds.some((d) => d.subscriptionId === second.id)).toBe(true);
  });

  it('lists the message events in the catalogue, flagged as high volume and batched', async () => {
    const cat = await ctx.app.inject({ method: 'GET', url: '/v1/events/catalogue', headers: H });
    const body = cat.json() as { events: { type: string; highVolume: boolean; batched: boolean; description: string }[]; batching: { size: number; flushSeconds: number } };
    expect(body.batching).toMatchObject({ size: ctx.app.config.MESSAGE_EVENT_BATCH_SIZE, flushSeconds: ctx.app.config.MESSAGE_EVENT_FLUSH_SECONDS });
    for (const t of MESSAGE_EVENTS) {
      const e = body.events.find((x) => x.type === t)!;
      expect(e.highVolume).toBe(true);
      expect(e.batched).toBe(true);
      expect(e.description).toContain('HIGH VOLUME');
    }
    expect(body.events.find((x) => x.type === 'contact.created')!.highVolume).toBe(false);
    expect(body.events.find((x) => x.type === 'payment.recorded')).toBeTruthy();
  });
});
