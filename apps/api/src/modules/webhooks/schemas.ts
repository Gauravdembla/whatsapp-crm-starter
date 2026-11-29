import { z } from 'zod';
import { WEBHOOK_EVENTS, DELIVERY_STATUSES, ACTOR_TYPES, isMessageEvent } from '@aoe/shared';

const headers = z.record(z.string().regex(/^[A-Za-z0-9-]+$/, 'Invalid header name').max(100), z.string().max(2000)).refine(
  (h) => !Object.keys(h).some((k) => /^(content-type|x-aoe-.*|host|content-length)$/i.test(k)), 'Reserved header',
);
const url = z.string().url().refine((u) => /^https?:\/\//i.test(u), 'Must be http(s)');

export const subscriptionDto = z.object({
  id: z.string().uuid(), name: z.string(), url: z.string(), events: z.array(z.enum(WEBHOOK_EVENTS)), isEnabled: z.boolean(),
  headers: z.record(z.string(), z.string()).nullable(), consecutiveFailures: z.number(), lastSuccessAt: z.date().nullable(), lastFailureAt: z.date().nullable(),
  createdBy: z.string().uuid().nullable(), createdAt: z.date(), updatedAt: z.date(),
});
export const createSubscriptionBody = z.object({
  name: z.string().trim().min(1).max(100), url, events: z.array(z.enum(WEBHOOK_EVENTS)).min(1), isEnabled: z.boolean().default(true), headers: headers.nullable().optional(),
});
export const patchSubscriptionBody = createSubscriptionBody.partial();
export const createdSubscriptionResponse = subscriptionDto.extend({ secret: z.string() });

export const deliveryDto = z.object({
  id: z.string().uuid(), subscriptionId: z.string().uuid(), eventId: z.string().uuid(), eventType: z.enum(WEBHOOK_EVENTS),
  payload: z.record(z.string(), z.unknown()), status: z.enum(DELIVERY_STATUSES), attempts: z.number(), nextAttemptAt: z.date().nullable(),
  responseStatus: z.number().nullable(), responseBody: z.string().nullable(), durationMs: z.number().nullable(), lastError: z.string().nullable(),
  createdAt: z.date(), deliveredAt: z.date().nullable(),
});
export const testResponse = z.object({ ok: z.boolean(), status: z.number().nullable(), durationMs: z.number(), error: z.string().nullable(), body: z.string().nullable() });

export const catalogueResponse = z.object({
  events: z.array(z.object({
    type: z.enum(WEBHOOK_EVENTS),
    description: z.string(),
    highVolume: z.boolean().describe('Per-message events: one campaign can emit hundreds of thousands, delivered in batches rather than one POST each'),
    batched: z.boolean().describe('true when deliveries of this type carry `data.events[]` (a batch) instead of a single object'),
  })),
  batching: z.object({
    size: z.number().describe('Maximum number of message events in one delivery'),
    flushSeconds: z.number().describe('How long the spool waits before flushing a partial batch'),
  }).describe('How per-message events are grouped before delivery'),
});
export const domainEventDto = z.object({
  id: z.number(), eventId: z.string().uuid(), type: z.enum(WEBHOOK_EVENTS), aggregateType: z.string().nullable(), aggregateId: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()), actorType: z.enum(ACTOR_TYPES).nullable(), actorId: z.string().uuid().nullable(), occurredAt: z.date(),
});

export const EVENT_DESCRIPTIONS: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  'contact.created': 'A contact was created', 'contact.updated': 'A contact was edited', 'contact.deleted': 'A contact was deleted',
  'contact.lifecycle_changed': 'Lead / customer / webinar-lead status changed', 'contact.tag_applied': 'A tag was applied to a contact',
  'contact.tag_removed': 'A tag was removed from a contact', 'contact.suppressed': 'A contact was added to the suppression list',
  'contact.opted_out': 'A contact replied STOP or otherwise opted out', 'webinar.current_changed': 'The current webinar changed (legacy currentWebinar)',
  'campaign.started': 'A campaign started sending', 'campaign.completed': 'A campaign finished', 'campaign.paused': 'A campaign was paused',
  'batch_run.ready': 'A daily batch run is ready for allocation', 'connection.error': 'A WhatsApp connection reported an error',
  'payment.recorded': 'A payment was pushed in and added to a contact trail',
  'message.sent': 'HIGH VOLUME — a campaign message was accepted by WhatsApp',
  'message.delivered': "HIGH VOLUME — a campaign message reached the recipient's phone",
  'message.read': 'HIGH VOLUME — a campaign message was opened',
  'message.failed': 'HIGH VOLUME — a campaign message could not be delivered (carries errorCode/errorTitle/errorDetail)',
  'message.replied': 'HIGH VOLUME — a contact replied on WhatsApp (carries the inbound text and type)',
};

export const eventCatalogue = () => WEBHOOK_EVENTS.map((type) => ({
  type, description: EVENT_DESCRIPTIONS[type], highVolume: isMessageEvent(type), batched: isMessageEvent(type),
}));
