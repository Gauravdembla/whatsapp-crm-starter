import type { FastifyInstance } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { domainEvents, webhookDeliveries, webhookSubscriptions } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { newId } from '../lib/ids.js';
import { sendJob } from '../lib/queue.js';
import { AUTO_DISABLE_AFTER_FAILURES, RETRY_SCHEDULE_MIN, postWebhook, type WebhookEnvelope } from '../lib/webhooks.js';

/** Creates one pending delivery per enabled subscription listening to the event's type. */
export async function fanoutEvent(app: FastifyInstance, eventId: string): Promise<string[]> {
  const [ev] = await app.db.select().from(domainEvents).where(eq(domainEvents.eventId, eventId)).limit(1);
  if (!ev) throw new Error(`domain event ${eventId} not found (yet)`);
  const subs = await app.db.select({ id: webhookSubscriptions.id }).from(webhookSubscriptions)
    .where(and(eq(webhookSubscriptions.isEnabled, true), sql`${webhookSubscriptions.events} @> array[${ev.type}]::webhook_event[]`));
  const envelope: WebhookEnvelope = { id: ev.eventId, type: ev.type, occurredAt: ev.occurredAt.toISOString(), data: ev.payload };
  const ids: string[] = [];
  for (const s of subs) {
    const id = newId();
    await app.db.insert(webhookDeliveries).values({ id, subscriptionId: s.id, eventId: ev.eventId, eventType: ev.type, payload: envelope, status: 'pending', nextAttemptAt: new Date() });
    await sendJob(app, QUEUES.eventsDeliver, { deliveryId: id });
    ids.push(id);
  }
  return ids;
}

/** One delivery attempt; schedules the next retry or marks the delivery dead. */
export async function deliverWebhook(app: FastifyInstance, deliveryId: string, now = new Date()): Promise<void> {
  const [row] = await app.db.select({ d: webhookDeliveries, s: webhookSubscriptions }).from(webhookDeliveries)
    .innerJoin(webhookSubscriptions, eq(webhookSubscriptions.id, webhookDeliveries.subscriptionId))
    .where(eq(webhookDeliveries.id, deliveryId)).limit(1);
  if (!row) { app.log.warn({ deliveryId }, 'webhook delivery not found'); return; }
  const { d, s } = row;
  if (d.status === 'success' || d.status === 'dead') return;
  if (!s.isEnabled) {
    await app.db.update(webhookDeliveries).set({ status: 'dead', lastError: 'subscription disabled', nextAttemptAt: null }).where(eq(webhookDeliveries.id, d.id));
    return;
  }
  const r = await postWebhook(app, s, d.id, d.payload as unknown as WebhookEnvelope);
  const attempts = d.attempts + 1;
  const base = { attempts, responseStatus: r.status, responseBody: r.body, durationMs: r.durationMs, lastError: r.error ?? (r.ok ? null : `HTTP ${r.status}`) };
  if (r.ok) {
    await app.db.update(webhookDeliveries).set({ ...base, status: 'success', deliveredAt: now, nextAttemptAt: null }).where(eq(webhookDeliveries.id, d.id));
    await app.db.update(webhookSubscriptions).set({ consecutiveFailures: 0, lastSuccessAt: now }).where(eq(webhookSubscriptions.id, s.id));
    return;
  }
  const delayMin = RETRY_SCHEDULE_MIN[attempts - 1];
  const nextAttemptAt = delayMin === undefined ? null : new Date(now.getTime() + delayMin * 60_000);
  await app.db.update(webhookDeliveries).set({ ...base, status: nextAttemptAt ? 'failed' : 'dead', nextAttemptAt }).where(eq(webhookDeliveries.id, d.id));
  const failures = s.consecutiveFailures + 1;
  const disable = failures >= AUTO_DISABLE_AFTER_FAILURES;
  await app.db.update(webhookSubscriptions).set({ consecutiveFailures: failures, lastFailureAt: now, ...(disable ? { isEnabled: false } : {}) }).where(eq(webhookSubscriptions.id, s.id));
  if (disable) app.log.warn({ subscriptionId: s.id, failures }, 'webhook subscription auto-disabled');
  if (nextAttemptAt && !disable) await sendJob(app, QUEUES.eventsDeliver, { deliveryId: d.id }, { startAfter: nextAttemptAt });
}

registerJob<{ eventId: string }>({
  queue: QUEUES.eventsFanout,
  options: { retryLimit: 5, retryDelay: 3, retryBackoff: true },
  workOptions: { batchSize: 10 },
  async handler(app, jobs) { for (const j of jobs) await fanoutEvent(app, j.data.eventId); },
});

registerJob<{ deliveryId: string }>({
  queue: QUEUES.eventsDeliver,
  options: { retryLimit: 2, retryDelay: 30, expireInSeconds: 60 },
  workOptions: { batchSize: 5 },
  async handler(app, jobs) { for (const j of jobs) await deliverWebhook(app, j.data.deliveryId); },
});
