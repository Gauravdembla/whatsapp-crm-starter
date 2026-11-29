import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { webhookSubscriptions, webhookDeliveries, domainEvents } from '@aoe/db';
import { WEBHOOK_EVENTS } from '@aoe/shared';
import { okResponse } from '../auth/schemas.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { randomToken } from '../../lib/crypto.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { pageQuery, paged } from '../../lib/pagination.js';
import { sendJob } from '../../lib/queue.js';
import { QUEUES } from '../../plugins/boss.js';
import { postWebhook } from '../../lib/webhooks.js';
import {
  subscriptionDto, createSubscriptionBody, patchSubscriptionBody, createdSubscriptionResponse, deliveryDto, testResponse,
  catalogueResponse, domainEventDto, eventCatalogue,
} from './schemas.js';
import { MESSAGE_EVENT_BATCH } from '../../lib/message-events.js';

const idParam = z.object({ id: z.string().uuid() });
type Sub = typeof webhookSubscriptions.$inferSelect;
const toDto = ({ secretEnc: _s, legacyId: _l, ...rest }: Sub) => rest;

const webhookRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = app.db; const T = ['webhooks'];
  const admin = app.requireUser(['admin']); const read = app.requireUser(['admin', 'manager']);

  const getSub = async (id: string): Promise<Sub> => {
    const [s] = await db.select().from(webhookSubscriptions).where(eq(webhookSubscriptions.id, id)).limit(1);
    if (!s) throw notFound('Webhook subscription'); return s;
  };

  app.get('/webhook-subscriptions', { preHandler: read, schema: { tags: T, response: { 200: z.array(subscriptionDto) } } }, async () =>
    (await db.select().from(webhookSubscriptions).orderBy(asc(webhookSubscriptions.createdAt))).map(toDto));

  app.post('/webhook-subscriptions', { preHandler: admin, schema: { tags: T, body: createSubscriptionBody, response: { 201: createdSubscriptionResponse } } }, async (req, reply) => {
    const secret = `whsec_${randomToken(32)}`;
    const [s] = await db.insert(webhookSubscriptions).values({
      id: newId(), name: req.body.name, url: req.body.url, events: req.body.events, isEnabled: req.body.isEnabled, headers: req.body.headers ?? null,
      secretEnc: app.cipher.encrypt(secret), createdBy: req.auth!.id,
    }).returning();
    await audit(db, req, { action: 'webhook_subscription.create', entityType: 'webhook_subscription', entityId: s!.id, changes: { after: { name: s!.name, url: s!.url, events: s!.events } } });
    reply.status(201); return { ...toDto(s!), secret };
  });

  app.patch('/webhook-subscriptions/:id', { preHandler: admin, schema: { tags: T, params: idParam, body: patchSubscriptionBody, response: { 200: subscriptionDto } } }, async (req) => {
    const cur = await getSub(req.params.id);
    const reEnabled = req.body.isEnabled === true && !cur.isEnabled;
    const [s] = await db.update(webhookSubscriptions).set({ ...req.body, ...(reEnabled ? { consecutiveFailures: 0 } : {}), updatedAt: new Date() })
      .where(eq(webhookSubscriptions.id, cur.id)).returning();
    await audit(db, req, { action: 'webhook_subscription.update', entityType: 'webhook_subscription', entityId: cur.id, changes: { before: { url: cur.url, events: cur.events, isEnabled: cur.isEnabled }, after: req.body } });
    return toDto(s!);
  });

  app.delete('/webhook-subscriptions/:id', { preHandler: admin, schema: { tags: T, params: idParam, response: { 200: okResponse } } }, async (req) => {
    const cur = await getSub(req.params.id);
    await db.delete(webhookSubscriptions).where(eq(webhookSubscriptions.id, cur.id));
    await audit(db, req, { action: 'webhook_subscription.delete', entityType: 'webhook_subscription', entityId: cur.id, changes: { before: { name: cur.name, url: cur.url } } });
    return { ok: true as const };
  });

  app.post('/webhook-subscriptions/:id/test', { preHandler: admin, schema: { tags: T, params: idParam, response: { 200: testResponse } } }, async (req) => {
    const cur = await getSub(req.params.id);
    const deliveryId = newId();
    const r = await postWebhook(app, cur, deliveryId, { id: deliveryId, type: 'ping', occurredAt: new Date().toISOString(), data: { subscriptionId: cur.id, name: cur.name } });
    await audit(db, req, { action: 'webhook_subscription.test', entityType: 'webhook_subscription', entityId: cur.id, changes: { ok: r.ok, status: r.status } });
    return r;
  });

  app.get('/webhook-subscriptions/:id/deliveries', { preHandler: read, schema: { tags: T, params: idParam, querystring: pageQuery, response: { 200: paged(deliveryDto) } } }, async (req) => {
    await getSub(req.params.id);
    const c = decodeCursor<{ t: string; i: string }>(req.query.cursor);
    const rows = await db.select().from(webhookDeliveries).where(and(
      eq(webhookDeliveries.subscriptionId, req.params.id),
      c ? sql`(${webhookDeliveries.createdAt}, ${webhookDeliveries.id}) < (${new Date(c.t)}::timestamptz, ${c.i}::uuid)` : undefined,
    )).orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id)).limit(req.query.limit + 1);
    const hasMore = rows.length > req.query.limit; const data = rows.slice(0, req.query.limit); const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  });

  app.post('/webhook-deliveries/:id/redeliver', { preHandler: admin, schema: { tags: T, params: idParam, response: { 202: deliveryDto } } }, async (req, reply) => {
    const [cur] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, req.params.id)).limit(1);
    if (!cur) throw notFound('Webhook delivery');
    if (cur.status === 'pending') throw badRequest('Delivery is already pending');
    const [d] = await db.update(webhookDeliveries).set({ status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null }).where(eq(webhookDeliveries.id, cur.id)).returning();
    await sendJob(app, QUEUES.eventsDeliver, { deliveryId: cur.id });
    await audit(db, req, { action: 'webhook_delivery.redeliver', entityType: 'webhook_delivery', entityId: cur.id });
    reply.status(202); return d!;
  });

  app.get('/events/catalogue', { preHandler: read, schema: { tags: ['events'], response: { 200: catalogueResponse } } }, async () =>
    ({ events: eventCatalogue(), batching: { size: MESSAGE_EVENT_BATCH.size(app), flushSeconds: MESSAGE_EVENT_BATCH.flushSeconds(app) } }));

  app.get('/events', { preHandler: admin, schema: { tags: ['events'], querystring: pageQuery.extend({ type: z.enum(WEBHOOK_EVENTS).optional() }), response: { 200: paged(domainEventDto) } } }, async (req) => {
    const c = decodeCursor<{ t: string; i: number }>(req.query.cursor);
    const rows = await db.select().from(domainEvents).where(and(
      req.query.type ? eq(domainEvents.type, req.query.type) : undefined,
      c ? sql`(${domainEvents.occurredAt}, ${domainEvents.id}) < (${new Date(c.t)}::timestamptz, ${c.i}::bigint)` : undefined,
    )).orderBy(desc(domainEvents.occurredAt), desc(domainEvents.id)).limit(req.query.limit + 1);
    const hasMore = rows.length > req.query.limit; const data = rows.slice(0, req.query.limit); const last = data.at(-1);
    return { data, pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.occurredAt.toISOString(), i: last.id }) : null } };
  });
};
export default webhookRoutes;
