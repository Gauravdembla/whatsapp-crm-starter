import type { FastifyInstance } from 'fastify';
import { webhookDeliveries } from '@aoe/db';
import type { MessageEvent } from '@aoe/shared';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { newId } from '../lib/ids.js';
import { sendJob } from '../lib/queue.js';
import { buildPayloads, claimSpool, spoolDepth, subscribersFor, MESSAGE_EVENT_BATCH, type MessageEventPayload } from '../lib/message-events.js';
import type { WebhookEnvelope } from '../lib/webhooks.js';

/** Rows claimed per pass, and passes per job run — 20 batches x 25 passes = 50k events before re-queueing. */
const BATCHES_PER_PASS = 20;
const PASSES_PER_RUN = 25;

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export interface FlushSummary { events: number; batches: number; deliveries: number; requeued: boolean }

/**
 * Drains the message-event spool into batched webhook deliveries.
 *
 * One delivery carries up to `MESSAGE_EVENT_BATCH_SIZE` events of a single type as
 * `data.events[]`, so a 50k-recipient campaign (up to 200k events) becomes ~2k POSTs per
 * subscriber instead of 200k. Subscribers that want none of the message events cost nothing:
 * the spool is never written in the first place.
 */
export async function flushMessageEvents(app: FastifyInstance): Promise<FlushSummary> {
  const size = MESSAGE_EVENT_BATCH.size(app);
  const out: FlushSummary = { events: 0, batches: 0, deliveries: 0, requeued: false };
  const subs = new Map<MessageEvent, string[]>();
  const subscribers = async (type: MessageEvent) => {
    let list = subs.get(type);
    if (!list) { list = (await subscribersFor(app, type)).map(s => s.id); subs.set(type, list); }
    return list;
  };

  for (let pass = 0; pass < PASSES_PER_RUN; pass++) {
    const rows = await claimSpool(app, size * BATCHES_PER_PASS);
    if (!rows.length) return out;
    out.events += rows.length;
    const payloads = await buildPayloads(app, rows);
    const byType = new Map<MessageEvent, MessageEventPayload[]>();
    rows.forEach((r, i) => {
      const t = r.type as MessageEvent;
      byType.set(t, [...(byType.get(t) ?? []), payloads[i]!]);
    });

    for (const [type, list] of byType) {
      const targets = await subscribers(type);
      for (const events of chunk(list, size)) {
        out.batches++;
        if (!targets.length) continue;
        const batchId = newId();
        const envelope: WebhookEnvelope = {
          id: batchId, type, occurredAt: new Date().toISOString(),
          data: { batch: true, count: events.length, events },
        };
        const ids = targets.map(subscriptionId => ({ id: newId(), subscriptionId, eventId: batchId, eventType: type, payload: envelope, status: 'pending' as const, nextAttemptAt: new Date() }));
        await app.db.insert(webhookDeliveries).values(ids);
        for (const d of ids) await sendJob(app, QUEUES.eventsDeliver, { deliveryId: d.id });
        out.deliveries += ids.length;
      }
    }
    if (rows.length < size * BATCHES_PER_PASS) return out;
  }

  if (await spoolDepth(app)) {
    out.requeued = true;
    await sendJob(app, QUEUES.messageEventsFlush, {}, { singletonKey: 'message-events', queueOptions: { policy: 'short' } });
  }
  return out;
}

registerJob<Record<string, never>>({
  queue: QUEUES.messageEventsFlush,
  options: { retryLimit: 5, retryDelay: 10, retryBackoff: true, policy: 'short' },
  workOptions: { batchSize: 1 },
  async handler(app) { await flushMessageEvents(app); },
});
