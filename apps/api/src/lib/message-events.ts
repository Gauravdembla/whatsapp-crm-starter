import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { messageEventOutbox, webhookSubscriptions, type Db, type DbTx } from '@aoe/db';
import { MESSAGE_EVENTS, type MessageEvent } from '@aoe/shared';
import { QUEUES } from '../plugins/boss.js';
import { sendJob } from './queue.js';
import { pgArray } from './sql.js';

export const MESSAGE_EVENT_BATCH = {
  size: (app: FastifyInstance) => app.config.MESSAGE_EVENT_BATCH_SIZE,
  flushSeconds: (app: FastifyInstance) => app.config.MESSAGE_EVENT_FLUSH_SECONDS,
};

export interface MessageEventSeed {
  type: MessageEvent;
  wamid: string;
  status: string;
  occurredAt: Date;
  recipientId?: number | null;
  inboundId?: number | null;
  errorCode?: number | null;
  errorTitle?: string | null;
  errorDetail?: string | null;
}

/** Cheap "is anyone even listening?" guard, cached per app for one flush window. */
const subscriberCache = new WeakMap<FastifyInstance, { until: number; value: boolean }>();
export const resetMessageSubscriberCache = (app: FastifyInstance) => subscriberCache.delete(app);

export async function hasMessageSubscribers(app: FastifyInstance, now = Date.now()): Promise<boolean> {
  const hit = subscriberCache.get(app);
  if (hit && now < hit.until) return hit.value;
  const [row] = await app.db.select({ id: webhookSubscriptions.id }).from(webhookSubscriptions)
    .where(and(eq(webhookSubscriptions.isEnabled, true), sql`${webhookSubscriptions.events} && array[${sql.join(MESSAGE_EVENTS.map(e => sql`${e}`), sql`, `)}]::webhook_event[]`))
    .limit(1);
  subscriberCache.set(app, { until: now + Math.max(1, app.config.MESSAGE_EVENT_FLUSH_SECONDS) * 1000, value: !!row });
  return !!row;
}

/**
 * Appends message events to the spool and asks for one flush. Nothing is written when no enabled
 * subscription wants message events, so the normal case costs a single cached lookup.
 * The flush job is `singletonKey`-deduped, so 200k events in a campaign still ask for one flush
 * per window rather than one job per event.
 */
export async function spoolMessageEvents(app: FastifyInstance, db: Db | DbTx, seeds: MessageEventSeed[]): Promise<number> {
  if (!seeds.length || !(await hasMessageSubscribers(app))) return 0;
  await db.insert(messageEventOutbox).values(seeds.map(s => ({
    type: s.type, wamid: s.wamid, status: s.status, occurredAt: s.occurredAt,
    recipientId: s.recipientId ?? null, inboundId: s.inboundId ?? null,
    errorCode: s.errorCode ?? null, errorTitle: s.errorTitle ?? null, errorDetail: s.errorDetail ?? null,
  })));
  await sendJob(app, QUEUES.messageEventsFlush, {}, {
    startAfter: app.config.MESSAGE_EVENT_FLUSH_SECONDS,
    singletonKey: 'message-events',
    queueOptions: { policy: 'short' },
  });
  return seeds.length;
}

export interface ContactPart { id: string; name: string | null; phone: string | null; email: string | null; lifecycle: string; tags: string[] }
export interface MessageEventPayload {
  messageId: string;
  status: string;
  occurredAt: string;
  campaign: { id: string; name: string } | null;
  connection: { id: string; name: string; provider: string } | null;
  contact: ContactPart | null;
  recipientPhone: string | null;
  errorCode?: number | null;
  errorTitle?: string | null;
  errorDetail?: string | null;
  text?: string | null;
  type?: string | null;
}

type OutboxRow = typeof messageEventOutbox.$inferSelect;

interface StatusContext { campaignId: string; campaignName: string; connectionId: string; connectionName: string; provider: string; phoneE164: string; contact: ContactPart | null }
interface InboundContext { connectionId: string | null; connectionName: string | null; provider: string | null; fromPhone: string; type: string; textBody: string | null; contact: ContactPart | null }

const contactOf = (r: { contactId: string | null; contactName: string | null; contactPhone: string | null; email: string | null; lifecycle: string | null; tags: string[] | null }): ContactPart | null =>
  r.contactId ? { id: r.contactId, name: r.contactName, phone: r.contactPhone, email: r.email, lifecycle: r.lifecycle!, tags: r.tags ?? [] } : null;

/** Two queries enrich a whole chunk: recipients (with campaign, connection, contact, tags) and inbound replies. */
async function loadContext(app: FastifyInstance, rows: OutboxRow[]) {
  const recipientIds = [...new Set(rows.map(r => r.recipientId).filter((v): v is number => v !== null))];
  const inboundIds = [...new Set(rows.map(r => r.inboundId).filter((v): v is number => v !== null))];
  const statuses = new Map<number, StatusContext>();
  const inbound = new Map<number, InboundContext>();

  if (recipientIds.length) {
    const res = await app.db.execute<{ id: string } & Record<string, never>>(sql`
      select cr.id, cr.phone_e164 as "phoneE164", c.id as "campaignId", c.name as "campaignName",
             conn.id as "connectionId", conn.name as "connectionName", conn.provider,
             ct.id as "contactId", ct.name as "contactName", ct.phone_e164 as "contactPhone", ct.email, ct.lifecycle::text as lifecycle,
             coalesce(tg.tags, '{}') as tags
      from campaign_recipients cr
      join campaigns c on c.id = cr.campaign_id
      join whatsapp_connections conn on conn.id = c.connection_id
      left join contacts ct on ct.id = cr.contact_id
      left join lateral (select array_agg(t.name order by t.name) as tags from contact_tags x join tags t on t.id = x.tag_id where x.contact_id = cr.contact_id) tg on true
      where cr.id = any(${pgArray(recipientIds, 'bigint')})`);
    for (const raw of res.rows) {
      const r = raw as unknown as StatusContext & { id: string | number; contactId: string | null; contactName: string | null; contactPhone: string | null; email: string | null; lifecycle: string | null; tags: string[] | null };
      statuses.set(Number(r.id), { campaignId: r.campaignId, campaignName: r.campaignName, connectionId: r.connectionId, connectionName: r.connectionName, provider: r.provider, phoneE164: r.phoneE164, contact: contactOf(r) });
    }
  }
  if (inboundIds.length) {
    const res = await app.db.execute(sql`
      select im.id, im.from_phone as "fromPhone", im.type, im.text_body as "textBody",
             conn.id as "connectionId", conn.name as "connectionName", conn.provider,
             ct.id as "contactId", ct.name as "contactName", ct.phone_e164 as "contactPhone", ct.email, ct.lifecycle::text as lifecycle,
             coalesce(tg.tags, '{}') as tags
      from inbound_messages im
      left join whatsapp_connections conn on conn.id = im.connection_id
      left join contacts ct on ct.id = im.contact_id
      left join lateral (select array_agg(t.name order by t.name) as tags from contact_tags x join tags t on t.id = x.tag_id where x.contact_id = im.contact_id) tg on true
      where im.id = any(${pgArray(inboundIds, 'bigint')})`);
    for (const raw of res.rows) {
      const r = raw as unknown as InboundContext & { id: string | number; contactId: string | null; contactName: string | null; contactPhone: string | null; email: string | null; lifecycle: string | null; tags: string[] | null };
      inbound.set(Number(r.id), { connectionId: r.connectionId, connectionName: r.connectionName, provider: r.provider, fromPhone: r.fromPhone, type: r.type, textBody: r.textBody, contact: contactOf(r) });
    }
  }
  return { statuses, inbound };
}

/** Turns spool rows into the self-contained payloads an external system can act on without calling back. */
export async function buildPayloads(app: FastifyInstance, rows: OutboxRow[]): Promise<MessageEventPayload[]> {
  const { statuses, inbound } = await loadContext(app, rows);
  const out: MessageEventPayload[] = [];
  for (const r of rows) {
    const base = { messageId: r.wamid, status: r.status, occurredAt: r.occurredAt.toISOString() };
    if (r.inboundId !== null) {
      const c = inbound.get(r.inboundId);
      out.push({
        ...base, campaign: null,
        connection: c?.connectionId ? { id: c.connectionId, name: c.connectionName!, provider: c.provider! } : null,
        contact: c?.contact ?? null, recipientPhone: c?.fromPhone ?? null, text: c?.textBody ?? null, type: c?.type ?? null,
      });
      continue;
    }
    const c = r.recipientId !== null ? statuses.get(r.recipientId) : undefined;
    out.push({
      ...base,
      campaign: c ? { id: c.campaignId, name: c.campaignName } : null,
      connection: c ? { id: c.connectionId, name: c.connectionName, provider: c.provider } : null,
      contact: c?.contact ?? null, recipientPhone: c?.phoneE164 ?? null,
      ...(r.status === 'failed' ? { errorCode: r.errorCode, errorTitle: r.errorTitle, errorDetail: r.errorDetail } : {}),
    });
  }
  return out;
}

/** Subscriptions listening to one message event type. */
export async function subscribersFor(app: FastifyInstance, type: MessageEvent) {
  return app.db.select({ id: webhookSubscriptions.id }).from(webhookSubscriptions)
    .where(and(eq(webhookSubscriptions.isEnabled, true), sql`${webhookSubscriptions.events} @> array[${type}]::webhook_event[]`));
}

/** Claims up to `limit` spool rows and removes them, so two workers never deliver the same event. */
export async function claimSpool(app: FastifyInstance, limit: number): Promise<OutboxRow[]> {
  const res = await app.db.execute(sql`
    with picked as (
      select id from ${messageEventOutbox} order by id limit ${limit} for update skip locked
    )
    delete from ${messageEventOutbox} o using picked p where o.id = p.id
    returning o.id, o.type, o.recipient_id as "recipientId", o.inbound_id as "inboundId", o.wamid, o.status,
              o.occurred_at as "occurredAt", o.error_code as "errorCode", o.error_title as "errorTitle",
              o.error_detail as "errorDetail", o.created_at as "createdAt"`);
  // pg hands bigints back as strings; the enrichment maps are keyed by number.
  return (res.rows as unknown as OutboxRow[]).map(r => ({
    ...r, id: Number(r.id),
    recipientId: r.recipientId === null ? null : Number(r.recipientId),
    inboundId: r.inboundId === null ? null : Number(r.inboundId),
    occurredAt: new Date(r.occurredAt), createdAt: new Date(r.createdAt),
  }));
}

export const spoolDepth = async (app: FastifyInstance): Promise<number> =>
  Number((await app.db.select({ n: sql<number>`count(*)::int` }).from(messageEventOutbox))[0]?.n ?? 0);
