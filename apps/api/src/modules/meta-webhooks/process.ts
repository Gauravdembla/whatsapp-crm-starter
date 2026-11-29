import { eq, sql } from 'drizzle-orm';
import { webhookInbox, whatsappConnections } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { toE164 } from '@aoe/normaliser';
import type { MessageEvent } from '@aoe/shared';
import { newId } from '../../lib/ids.js';
import { spoolMessageEvents, type MessageEventSeed } from '../../lib/message-events.js';
import { recordActivities, type ActivityInput } from '../contacts/activities.js';
import { markIfIgnored } from '../replies/ignore-rules.js';
import { sendJob } from '../../lib/queue.js';
import { QUEUES } from '../../plugins/boss.js';

interface StatusEvent {
  id: string; status: string; timestamp?: string; recipient_id?: string; biz_opaque_callback_data?: string;
  conversation?: { id?: string; origin?: { type?: string } }; pricing?: { billable?: boolean; category?: string };
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface InboundMessage {
  id: string; from: string; timestamp?: string; type?: string; text?: { body?: string };
  button?: { payload?: string; text?: string }; interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
}
interface ChangeValue {
  messaging_product?: string; metadata?: { phone_number_id?: string; display_phone_number?: string };
  statuses?: StatusEvent[]; messages?: InboundMessage[]; errors?: { code?: number; title?: string; message?: string }[];
  event?: string; current_limit?: string; ban_info?: unknown;
}
interface Payload {
  entry?: { id?: string; changes?: { field?: string; value?: ChangeValue }[] }[];
  /** The wa.team send acknowledgement, which is not Meta-shaped and arrives before any status. */
  message?: { queue_id?: string; message_status?: string };
  response?: { contacts?: { input?: string; wa_id?: string }[]; messages?: { id?: string; message_status?: string }[] };
}

/**
 * the owner's rule (26 Sep): a reply or button that contains the word "stop", in any case, unsubscribes
 * at once ("Stop promotions", "STOP", "please stop sending"). Anything else typed is read by AI
 * (jobs/reply-optout-check.ts); "nonstop" or "stopwatch" do not count.
 */
export const isOptOutText = (s: string | undefined | null) => !!s && /\bstop\b/i.test(s);
/** the owner, 27 Sep: a reply that is only a link or only numbers is ignored (kept, hidden, never sent to the AI). */
export const isNoiseReply = (s: string | null | undefined): boolean => {
  const t = s?.trim() ?? '';
  return /^((https?:\/\/|www\.)\S+)(\s+(https?:\/\/|www\.)\S+)*$/i.test(t) || /^[0-9][0-9\s.,+#*-]*$/.test(t);
};

const tsOf = (t: string | undefined) => (t && /^\d+$/.test(t) ? new Date(Number(t) * 1000) : new Date());

export interface ProcessSummary { statuses: number; updated: number; external: number; messages: number; optOuts: number; events: number }

/**
 * Meta echoes the sender's own tracking blob back on every status. wa.team puts a doubly-encoded
 * JSON string in `field` carrying the template and campaign; other senders put base64 or nothing,
 * and anything unrecognised is simply dropped.
 */
export function trackingOf(blob: string | undefined): { template: string | null; campaign: string | null } {
  const empty = { template: null, campaign: null };
  if (!blob) return empty;
  try {
    const outer = JSON.parse(blob) as { field?: unknown };
    if (typeof outer.field !== 'string') return empty;
    const inner = JSON.parse(outer.field) as { template?: unknown; campaign?: unknown };
    return {
      template: typeof inner.template === 'string' && inner.template ? inner.template : null,
      campaign: typeof inner.campaign === 'string' && inner.campaign ? inner.campaign : null,
    };
  } catch { return empty; }
}

/** Only the statuses that move a recipient forward carry a webhook event. */
const STATUS_EVENT: Record<string, MessageEvent | undefined> = { sent: 'message.sent', delivered: 'message.delivered', read: 'message.read', failed: 'message.failed' };

/** Returns the recipient id when this status actually advanced the row (monotonic rank), else null. */
async function applyStatus(app: FastifyInstance, s: StatusEvent): Promise<{ recipientId: number; at: Date; err: StatusEvent['errors'] } | null> {
  const status = s.status.toLowerCase();
  const err = s.errors?.[0];
  const at = tsOf(s.timestamp);
  const isFailed = status === 'failed';
  const isRecipientStatus = ['sent', 'delivered', 'read', 'failed'].includes(status);
  const r = await app.db.execute(sql`
    with ev as (
      insert into message_events (recipient_id, wamid, status, occurred_at, error_code, error_title, error_message, error_details, conversation_id, conversation_origin, pricing_category, billable, raw)
      select r.id, ${s.id}, ${status}, ${at}, ${err?.code ?? null}, ${err?.title ?? null}, ${err?.message ?? null}, ${err?.error_data?.details ?? null},
             ${s.conversation?.id ?? null}, ${s.conversation?.origin?.type ?? null}, ${s.pricing?.category ?? null}, ${s.pricing?.billable ?? null}, ${JSON.stringify(s)}::jsonb
      from (select 1) x left join campaign_recipients r on r.wamid = ${s.id}
      on conflict (wamid, status) do nothing
      returning recipient_id
    )
    update campaign_recipients cr set
      status = ${status}::recipient_status,
      last_event_at = greatest(coalesce(cr.last_event_at, ${at}), ${at}),
      sent_at = case when ${status} = 'sent' then coalesce(cr.sent_at, ${at}) else cr.sent_at end,
      delivered_at = case when ${status} in ('delivered', 'read') then coalesce(cr.delivered_at, ${at}) else cr.delivered_at end,
      read_at = case when ${status} = 'read' then ${at} else cr.read_at end,
      failed_at = case when ${isFailed} then ${at} else cr.failed_at end,
      error_code = case when ${isFailed} then ${err?.code ?? null} else cr.error_code end,
      error_title = case when ${isFailed} then ${err?.title ?? null} else cr.error_title end,
      error_detail = case when ${isFailed} then ${[err?.message, err?.error_data?.details].filter(Boolean).join(' — ') || null} else cr.error_detail end
    from ev where cr.id = ev.recipient_id and ${isRecipientStatus}
      and (case when ${isFailed} then cr.status in ('queued', 'sending', 'sent') else recipient_status_rank(${status}::recipient_status) > recipient_status_rank(cr.status) end)
    returning cr.id`);
  const hit = r.rows[0] as { id: string | number } | undefined;
  return hit ? { recipientId: Number(hit.id), at, err: s.errors } : null;
}

interface ExternalContext { connectionId: string | null; phoneNumberId: string | null; wabaId: string | null }

/**
 * A status whose wamid belongs to no campaign of ours: the wa.team panel or the old sender put it
 * on the wire. The recipient phone on the callback is enough to hang it on the right contact, with
 * the same monotonic rule — a late `sent` never walks a `read` backwards.
 */
async function applyExternalStatus(app: FastifyInstance, s: StatusEvent, ctx: ExternalContext): Promise<{ contactId: string | null; failed: boolean } | null> {
  const status = s.status.toLowerCase();
  if (!['sent', 'delivered', 'read', 'failed'].includes(status)) return null;
  const phone = s.recipient_id ? toE164(`+${s.recipient_id.replace(/^\+/, '')}`) ?? `+${s.recipient_id}` : null;
  if (!phone) return null;
  const at = tsOf(s.timestamp);
  const err = s.errors?.[0];
  const detail = [err?.message, err?.error_data?.details].filter(Boolean).join(' — ') || null;
  const { template, campaign } = trackingOf(s.biz_opaque_callback_data);
  // A repeated callback for one of our own sends comes back unmatched, because the event insert
  // conflicts and the recipient update never runs. It is still ours, not an outside message.
  const mine = await app.db.execute(sql`select 1 from campaign_recipients where wamid = ${s.id} limit 1`);
  if (mine.rows.length) return null;
  const found = await app.db.execute(sql`select id from contacts where (phone_e164 = ${phone} or whatsapp_e164 = ${phone}) and deleted_at is null order by (phone_e164 = ${phone}) desc limit 1`);
  const contactId = (found.rows[0] as { id: string } | undefined)?.id ?? null;
  await app.db.execute(sql`
    insert into external_messages (wamid, contact_id, phone_e164, connection_id, phone_number_id, waba_id, template_name, campaign_label,
                                   provider_ref, status, sent_at, delivered_at, read_at, failed_at, error_code, error_title, error_detail, last_event_at)
    values (${s.id}, ${contactId}, ${phone}, ${ctx.connectionId}, ${ctx.phoneNumberId}, ${ctx.wabaId}, ${template}, ${campaign}, ${null},
            ${status}::recipient_status,
            ${['sent', 'delivered', 'read'].includes(status) ? at : null}, ${status === 'delivered' || status === 'read' ? at : null},
            ${status === 'read' ? at : null}, ${status === 'failed' ? at : null},
            ${err?.code ?? null}, ${err?.title ?? null}, ${detail}, ${at})
    on conflict (wamid) do update set
      contact_id = coalesce(external_messages.contact_id, excluded.contact_id),
      provider_ref = coalesce(external_messages.provider_ref, excluded.provider_ref),
      -- A wa.team send acknowledgement opens the row without a sender; Meta's status callback brings it.
      connection_id = coalesce(external_messages.connection_id, excluded.connection_id),
      phone_number_id = coalesce(external_messages.phone_number_id, excluded.phone_number_id),
      waba_id = coalesce(external_messages.waba_id, excluded.waba_id),
      template_name = coalesce(external_messages.template_name, excluded.template_name),
      campaign_label = coalesce(external_messages.campaign_label, excluded.campaign_label),
      status = case
        when ${status === 'failed'} then (case when external_messages.status = 'sent' then excluded.status else external_messages.status end)
        when recipient_status_rank(excluded.status) > recipient_status_rank(external_messages.status) then excluded.status
        else external_messages.status end,
      sent_at = least(coalesce(external_messages.sent_at, excluded.sent_at), coalesce(excluded.sent_at, external_messages.sent_at)),
      delivered_at = least(coalesce(external_messages.delivered_at, excluded.delivered_at), coalesce(excluded.delivered_at, external_messages.delivered_at)),
      read_at = coalesce(external_messages.read_at, excluded.read_at),
      failed_at = coalesce(external_messages.failed_at, excluded.failed_at),
      error_code = coalesce(external_messages.error_code, excluded.error_code),
      error_title = coalesce(external_messages.error_title, excluded.error_title),
      error_detail = coalesce(external_messages.error_detail, excluded.error_detail),
      last_event_at = greatest(external_messages.last_event_at, excluded.last_event_at)`);
  return { contactId, failed: status === 'failed' };
}

/** Blocks the number and its contact. Also used when the AI reads a typed reply as an unsubscribe. */
export async function suppressReplier(app: FastifyInstance, from: string, contactId: string | null, reason: string, source: string) {
  await app.db.execute(sql`insert into suppressions (id, phone_e164, phone_national, contact_id, reason, source, created_by_actor)
    values (${newId()}, ${from}, ${from.replace(/^\+91/, '').replace(/^\+/, '')}, ${contactId}, ${reason}, ${source}, 'system')
    on conflict (phone_e164) where phone_e164 is not null do nothing`);
  await app.db.execute(sql`update contacts set suppressed_at = coalesce(suppressed_at, now()) where (phone_e164 = ${from} or whatsapp_e164 = ${from}) and deleted_at is null`);
}

/** The SDK retries each AI call itself; a call that still fails leaves the reply marked unsure. */
export const REPLY_OPTOUT_QUEUE = { retryLimit: 0, expireInSeconds: 300 } as const;

async function queueOptOutCheck(app: FastifyInstance, inboundId: number) {
  await app.db.execute(sql`update inbound_messages set opt_out_check = 'pending' where id = ${inboundId}`);
  await sendJob(app, QUEUES.replyOptOutCheck, { inboundId }, { queueOptions: REPLY_OPTOUT_QUEUE });
}

async function applyMessage(app: FastifyInstance, connectionId: string | null, m: InboundMessage): Promise<{ optOut: boolean; inboundId: number | null; text: string | null; at: Date }> {
  const from = toE164(`+${m.from.replace(/^\+/, '')}`) ?? `+${m.from}`;
  const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? null;
  const payload = m.button?.payload ?? m.interactive?.button_reply?.id ?? null;
  const optOut = isOptOutText(text) || isOptOutText(payload);
  const contactRows = await app.db.execute(sql`select id from contacts where (phone_e164 = ${from} or whatsapp_e164 = ${from}) and deleted_at is null order by (phone_e164 = ${from}) desc limit 1`);
  const contactId = (contactRows.rows[0] as { id: string } | undefined)?.id ?? null;
  const at = tsOf(m.timestamp);
  const ins = await app.db.execute(sql`
    insert into inbound_messages (connection_id, contact_id, wamid, from_phone, type, text_body, payload, received_at, is_opt_out, handled_at)
    values (${connectionId}, ${contactId}, ${m.id}, ${from}, ${m.type ?? 'unknown'}, ${text}, ${JSON.stringify(m)}::jsonb, ${at}, ${optOut}, ${optOut ? new Date() : null})
    on conflict (wamid) do nothing returning id`);
  if (!ins.rows.length) return { optOut: false, inboundId: null, text, at };
  const inboundId = Number((ins.rows[0] as { id: string | number }).id);
  const noise = !optOut && m.type === 'text' && isNoiseReply(text);
  if (noise) await app.db.execute(sql`update inbound_messages set is_ignored = true where id = ${inboundId}`);
  const ignored = noise || await markIfIgnored(app, inboundId);
  if (contactId) {
    await app.db.execute(sql`insert into contact_message_stats (contact_id, last_inbound_at) values (${contactId}, now())
      on conflict (contact_id) do update set last_inbound_at = greatest(contact_message_stats.last_inbound_at, excluded.last_inbound_at)`);
  }
  if (optOut) await suppressReplier(app, from, contactId, `WhatsApp reply: ${text ?? payload ?? 'STOP'}`, 'whatsapp_reply');
  else if (m.type === 'text' && text?.trim() && !ignored) await queueOptOutCheck(app, inboundId);
  return { optOut, inboundId, text, at };
}

/**
 * The wa.team send acknowledgement: `{message: {queue_id}, response: {contacts, messages}}`. It is
 * the first sign a message exists, so the row is opened at `queued` and the queue id kept for
 * tracing; the status callbacks that follow advance it. Sending from the wa.team panel skips this
 * payload entirely, which is why nothing downstream depends on it.
 */
export async function applySendAck(app: FastifyInstance, payload: Payload): Promise<number> {
  const queueId = payload.message?.queue_id ?? null;
  const messages = payload.response?.messages ?? [];
  const contacts = payload.response?.contacts ?? [];
  let opened = 0;
  for (const [i, m] of messages.entries()) {
    const raw = contacts[i]?.wa_id ?? contacts[i]?.input ?? contacts[0]?.wa_id ?? null;
    if (!m.id || !raw) continue;
    const phone = toE164(`+${raw.replace(/^\+/, '')}`) ?? `+${raw}`;
    const mine = await app.db.execute(sql`select 1 from campaign_recipients where wamid = ${m.id} limit 1`);
    if (mine.rows.length) continue;
    const found = await app.db.execute(sql`select id from contacts where (phone_e164 = ${phone} or whatsapp_e164 = ${phone}) and deleted_at is null order by (phone_e164 = ${phone}) desc limit 1`);
    const contactId = (found.rows[0] as { id: string } | undefined)?.id ?? null;
    await app.db.execute(sql`
      insert into external_messages (wamid, contact_id, phone_e164, provider_ref, status, last_event_at)
      values (${m.id}, ${contactId}, ${phone}, ${queueId}, 'queued'::recipient_status, now())
      on conflict (wamid) do update set
        provider_ref = coalesce(external_messages.provider_ref, excluded.provider_ref),
        contact_id = coalesce(external_messages.contact_id, excluded.contact_id)`);
    opened++;
  }
  return opened;
}

/** Applies one stored Meta webhook payload: statuses → message_events + monotonic recipient status; messages → inbound + opt-outs; account errors → connection. */
export async function processInboxPayload(app: FastifyInstance, payload: Payload): Promise<ProcessSummary> {
  const out: ProcessSummary = { statuses: 0, updated: 0, external: 0, messages: 0, optOuts: 0, events: 0 };
  const failures: ActivityInput[] = [];
  out.external += await applySendAck(app, payload);
  const seeds: MessageEventSeed[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const phoneNumberId = v.metadata?.phone_number_id ?? null;
      const conn = phoneNumberId ? (await app.db.select({ id: whatsappConnections.id }).from(whatsappConnections).where(eq(whatsappConnections.phoneNumberId, phoneNumberId)).limit(1))[0] ?? null : null;
      for (const s of v.statuses ?? []) {
        out.statuses++;
        const hit = await applyStatus(app, s);
        if (!hit) {
          const ext = await applyExternalStatus(app, s, { connectionId: conn?.id ?? null, phoneNumberId, wabaId: entry.id ?? null });
          if (!ext) continue;
          out.external++;
          if (ext.failed && ext.contactId) {
            const e = s.errors?.[0];
            failures.push({
              contactId: ext.contactId, type: 'wa_message_status', title: 'WhatsApp message failed',
              description: [e?.title, e?.message].filter(Boolean).join(' — ') || null,
              data: { wamid: s.id, errorCode: e?.code ?? null, sentElsewhere: true }, occurredAt: tsOf(s.timestamp),
            });
          }
          continue;
        }
        out.updated++;
        const type = STATUS_EVENT[s.status.toLowerCase()];
        const e = hit.err?.[0];
        if (type) seeds.push({ type, wamid: s.id, status: s.status.toLowerCase(), occurredAt: hit.at, recipientId: hit.recipientId, errorCode: e?.code ?? null, errorTitle: e?.title ?? null, errorDetail: [e?.message, e?.error_data?.details].filter(Boolean).join(' — ') || null });
      }
      for (const m of v.messages ?? []) {
        out.messages++;
        const r = await applyMessage(app, conn?.id ?? null, m);
        if (r.optOut) out.optOuts++;
        if (r.inboundId !== null) seeds.push({ type: 'message.replied', wamid: m.id, status: 'replied', occurredAt: r.at, inboundId: r.inboundId });
      }
      const accountError = v.errors?.[0] ?? (change.field === 'account_update' && v.ban_info ? { code: 0, title: v.event, message: JSON.stringify(v.ban_info) } : null);
      if (accountError && conn) await app.db.update(whatsappConnections).set({ lastError: `${accountError.code ?? ''} ${accountError.title ?? ''}: ${accountError.message ?? ''}`.trim() }).where(eq(whatsappConnections.id, conn.id));
      if (change.field === 'phone_number_quality_update' && conn && v.current_limit) await app.db.update(whatsappConnections).set({ messagingTier: v.current_limit }).where(eq(whatsappConnections.id, conn.id));
    }
  }
  await recordActivities(app.db, null, failures);
  out.events = await spoolMessageEvents(app, app.db, seeds);
  return out;
}

export async function processInboxRow(app: FastifyInstance, inboxId: number): Promise<ProcessSummary | null> {
  const [row] = await app.db.select().from(webhookInbox).where(eq(webhookInbox.id, inboxId)).limit(1);
  if (!row || row.processedAt || !row.signatureValid) return null;
  try {
    const summary = await processInboxPayload(app, row.payload as Payload);
    await app.db.update(webhookInbox).set({ processedAt: new Date(), error: null, attempts: row.attempts + 1 }).where(eq(webhookInbox.id, inboxId));
    return summary;
  } catch (err) {
    await app.db.update(webhookInbox).set({ error: (err as Error).message.slice(0, 1000), attempts: row.attempts + 1 }).where(eq(webhookInbox.id, inboxId));
    throw err;
  }
}
