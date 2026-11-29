import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { judgeReply, type ReplyContext } from '../lib/opt-out-ai.js';
import { REPLY_OPTOUT_QUEUE, suppressReplier } from '../modules/meta-webhooks/process.js';

interface Row { id: number; from_phone: string; contact_id: string | null; text_body: string; received_at: Date; opt_out_check: string | null; interest: string | null }

const load = async (app: FastifyInstance, inboundId: number) =>
  ((await app.db.execute(sql`
    select id, from_phone, contact_id, text_body, received_at, opt_out_check, interest from inbound_messages where id = ${inboundId}`)).rows as unknown as Row[])[0];

/** The last template we sent this number before the reply, and their few replies before it. */
async function contextFor(app: FastifyInstance, r: Row): Promise<ReplyContext> {
  const sent = await app.db.execute(sql`
    select coalesce(t.body_text, e.template_name) as body from external_messages e
    left join lateral (select body_text from message_templates where name = e.template_name and body_text is not null limit 1) t on true
    where e.phone_e164 = ${r.from_phone} and coalesce(e.sent_at, e.created_at) <= ${r.received_at}
    order by e.last_event_at desc limit 1`);
  const earlier = await app.db.execute(sql`
    select text_body from inbound_messages
    where from_phone = ${r.from_phone} and id <> ${r.id} and received_at <= ${r.received_at} and text_body is not null
    order by received_at desc limit 3`);
  return {
    reply: r.text_body,
    sentMessage: (sent.rows[0] as { body: string | null } | undefined)?.body ?? null,
    earlierReplies: (earlier.rows as { text_body: string }[]).map((x) => x.text_body).reverse(),
  };
}

const alreadySuppressed = async (app: FastifyInstance, phone: string) =>
  (await app.db.execute(sql`select 1 from suppressions where phone_e164 = ${phone} limit 1`)).rows.length > 0;

/** A new typed reply: one AI call answers both "do they want us to stop?" and "are they interested?". */
export async function checkReplyOptOut(app: FastifyInstance, inboundId: number): Promise<string | null> {
  const r = await load(app, inboundId);
  if (!r || r.opt_out_check !== 'pending') return null;
  if (await alreadySuppressed(app, r.from_phone)) {
    await app.db.execute(sql`update inbound_messages set opt_out_check = null, opt_out_reason = 'Already unsubscribed before this reply, so not checked' where id = ${inboundId}`);
    return null;
  }
  const v = await judgeReply(app, await contextFor(app, r));
  await app.db.execute(sql`
    update inbound_messages set opt_out_check = ${v.decision}, opt_out_reason = ${v.reason},
      interest = ${v.interest}, interest_reason = ${v.interestReason},
      is_opt_out = ${v.decision === 'unsubscribe'}, handled_at = case when ${v.decision === 'unsubscribe'} then now() else handled_at end
    where id = ${inboundId}`);
  if (v.decision === 'unsubscribe') await suppressReplier(app, r.from_phone, r.contact_id, `AI read the WhatsApp reply "${r.text_body.slice(0, 200)}" as unsubscribe: ${v.reason}`, 'whatsapp_reply_ai');
  return v.decision;
}

/** Backfill for replies judged before interest existed: only the interest fields are written. */
export async function checkReplyInterest(app: FastifyInstance, inboundId: number): Promise<string | null> {
  const r = await load(app, inboundId);
  if (!r || r.interest !== null || !r.text_body) return null;
  if (await alreadySuppressed(app, r.from_phone)) return null;
  const v = await judgeReply(app, await contextFor(app, r));
  await app.db.execute(sql`update inbound_messages set interest = ${v.interest}, interest_reason = ${v.interestReason} where id = ${inboundId} and interest is null`);
  return v.interest;
}

registerJob<{ inboundId: number; interestOnly?: boolean }>({
  queue: QUEUES.replyOptOutCheck,
  options: REPLY_OPTOUT_QUEUE,
  workOptions: { batchSize: 5 },
  async handler(app, jobs) {
    for (const j of jobs) {
      try {
        if (j.data.interestOnly) await checkReplyInterest(app, j.data.inboundId);
        else await checkReplyOptOut(app, j.data.inboundId);
      } catch (err) {
        // The SDK has already retried; the reply waits for a person rather than being dropped.
        app.log.warn({ err, inboundId: j.data.inboundId }, 'reply check failed');
        if (j.data.interestOnly) continue;
        await app.db.execute(sql`update inbound_messages set opt_out_check = 'unsure', opt_out_reason = ${`AI check failed: ${(err as Error).message.slice(0, 200)}`}
          where id = ${j.data.inboundId} and opt_out_check = 'pending'`);
      }
    }
  },
});
