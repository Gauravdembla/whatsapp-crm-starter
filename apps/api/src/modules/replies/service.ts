import { sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import type { ListRepliesQuery, RepliesSummaryQuery } from './types.js';
import type { OPT_OUT_CHECKS } from './schemas.js';
import type { ReplyInterest } from '@aoe/shared';
import type { FastifyRequest } from 'fastify';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { sendJob } from '../../lib/queue.js';
import { QUEUES } from '../../plugins/boss.js';
import { REPLY_OPTOUT_QUEUE } from '../meta-webhooks/process.js';

/** Messages with no text group by their type instead, behind a byte no reply can contain. */
const GROUP_KEY = sql`coalesce(lower(im.text_body), chr(1) || im.type)`;

const rangeWhere = (q: { from?: Date; to?: Date; qText?: string; type?: string; optOut?: boolean; includeIgnored?: boolean; onlyIgnored?: boolean }): SQL[] => {
  const parts: SQL[] = [];
  if (q.from) parts.push(sql`im.received_at >= ${q.from}`);
  if (q.to) parts.push(sql`im.received_at < ${q.to}`);
  if (q.type) parts.push(sql`im.type = ${q.type}`);
  if (q.optOut !== undefined) parts.push(sql`im.is_opt_out = ${q.optOut}`);
  if (q.qText) parts.push(sql`im.text_body ilike ${`%${q.qText.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`}`);
  if (q.onlyIgnored) parts.push(sql`im.is_ignored`);
  else if (!q.includeIgnored) parts.push(sql`not im.is_ignored`);
  return parts;
};

const all = (parts: SQL[]): SQL => (parts.length ? sql.join(parts, sql` and `) : sql`true`);

/** Replies are a small table beside the status stream, so counting them exactly is affordable. */
export function repliesService(app: FastifyInstance) {
  return {
    async summary(q: RepliesSummaryQuery) {
      const scope = { from: q.from, to: q.to, qText: q.q, type: q.type, optOut: q.optOut };
      const where = all(rangeWhere({ ...scope, includeIgnored: q.includeIgnored, onlyIgnored: q.onlyIgnored }));
      // The ignored tally describes the window itself, so it ignores the hide/show toggle.
      const windowWhere = all(rangeWhere({ ...scope, includeIgnored: true }));
      const groups = await app.db.execute(sql`
        select min(im.text_body) as text, mode() within group (order by im.type) as type,
               bool_and(im.is_ignored) as is_ignored,
               count(*)::int as count, count(distinct im.contact_id)::int as contacts,
               count(*) filter (where im.is_opt_out)::int as opt_outs,
               count(*) filter (where im.contact_id is null)::int as unknown_senders,
               min(im.received_at) as first_at, max(im.received_at) as last_at
        from inbound_messages im
        where ${where}
        group by ${GROUP_KEY}
        order by count(*) desc, max(im.received_at) desc
        limit ${q.limit + 1}`);
      const rows = groups.rows as unknown as SummaryRow[];
      const totalsRes = await app.db.execute(sql`
        select count(*)::int as replies, count(distinct im.contact_id)::int as contacts,
               count(*) filter (where im.is_opt_out)::int as opt_outs,
               count(distinct ${GROUP_KEY})::int as distinct_replies,
               count(*) filter (where im.contact_id is null)::int as unknown_senders
        from inbound_messages im where ${where}`);
      const totals = (totalsRes.rows as unknown as TotalsRow[])[0];
      const ignoredRes = await app.db.execute(sql`
        select count(*)::int as ignored from inbound_messages im where ${windowWhere} and im.is_ignored`);
      const ignored = (ignoredRes.rows as unknown as { ignored: number }[])[0]?.ignored ?? 0;
      const byType = await app.db.execute(sql`
        select im.type, count(*)::int as count from inbound_messages im where ${where} group by 1 order by 2 desc`);
      return {
        data: rows.slice(0, q.limit).map(r => ({
          isIgnored: r.is_ignored, text: r.text, type: r.type, count: r.count, contacts: r.contacts, optOuts: r.opt_outs,
          unknownSenders: r.unknown_senders, firstAt: new Date(r.first_at), lastAt: new Date(r.last_at),
        })),
        totals: {
          replies: totals?.replies ?? 0, contacts: totals?.contacts ?? 0, optOuts: totals?.opt_outs ?? 0,
          distinctReplies: totals?.distinct_replies ?? 0, unknownSenders: totals?.unknown_senders ?? 0,
          ignored,
        },
        byType: (byType.rows as unknown as TypeRow[]).map(t => ({ type: t.type, count: t.count })),
        truncated: rows.length > q.limit,
      };
    },

    async list(q: ListRepliesQuery) {
      const parts = rangeWhere({ from: q.from, to: q.to, qText: q.q, type: q.type, optOut: q.optOut, includeIgnored: q.includeIgnored, onlyIgnored: q.onlyIgnored });
      if (q.text !== undefined) parts.push(sql`lower(coalesce(im.text_body, '')) = ${q.text.toLowerCase()}`);
      if (q.optOutCheck) parts.push(sql`im.opt_out_check = ${q.optOutCheck}`);
      if (q.interest) parts.push(sql`im.interest = ${q.interest}`);
      const cursor = decodeCursor<{ i: number }>(q.cursor);
      if (cursor) parts.push(sql`im.id < ${cursor.i}`);
      const res = await app.db.execute(sql`
        select im.id, im.wamid, im.type, im.text_body as text, im.from_phone, im.is_opt_out, im.is_ignored, im.received_at,
               im.contact_id, c.name as contact_name, im.opt_out_check, im.opt_out_reason, im.interest, im.interest_reason
        from inbound_messages im left join contacts c on c.id = im.contact_id
        where ${all(parts)} order by im.id desc limit ${q.limit + 1}`);
      const rows = res.rows as unknown as ReplyRow[];
      const hasMore = rows.length > q.limit;
      const data = rows.slice(0, q.limit);
      const last = data.at(-1);
      return {
        data: data.map(r => ({
          id: Number(r.id), wamid: r.wamid, type: r.type, text: r.text, fromPhone: r.from_phone,
          isOptOut: r.is_opt_out, isIgnored: r.is_ignored, receivedAt: new Date(r.received_at), contactId: r.contact_id, contactName: r.contact_name,
          optOutCheck: r.opt_out_check, optOutReason: r.opt_out_reason, interest: r.interest, interestReason: r.interest_reason,
        })),
        pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ i: Number(last.id) }) : null },
      };
    },

    /** A person overrides the AI's reading of a reply. */
    async setInterest(id: number, interest: ReplyInterest, req: FastifyRequest) {
      const who = req.auth?.kind === 'user' ? req.auth.email : 'API key';
      const res = await app.db.execute(sql`
        update inbound_messages set interest = ${interest}, interest_reason = ${`Set by ${who}`}
        where id = ${id} returning id`);
      if (!res.rows.length) throw notFound('Reply not found');
      await audit(app.db, req, { action: 'reply.interest', entityType: 'inbound_message', entityId: String(id), changes: { after: { interest } } });
    },

    /** Replies from the last N days that were never judged for interest go to the AI, a few at a time. */
    async backfillInterest(days: number) {
      const res = await app.db.execute(sql`
        select id from inbound_messages
        where interest is null and text_body is not null and type = 'text' and not is_ignored and not is_opt_out
          and received_at >= now() - ${sql.raw(String(days))} * interval '1 day'
        order by id desc limit 5000`);
      const ids = (res.rows as { id: string | number }[]).map((r) => Number(r.id));
      for (const inboundId of ids) await sendJob(app, QUEUES.replyOptOutCheck, { inboundId, interestOnly: true }, { queueOptions: REPLY_OPTOUT_QUEUE });
      return { queued: ids.length };
    },
  };
}

interface SummaryRow { text: string | null; type: string; is_ignored: boolean; count: number; contacts: number; opt_outs: number; unknown_senders: number; first_at: string; last_at: string }
interface TotalsRow { replies: number; contacts: number; opt_outs: number; distinct_replies: number; unknown_senders: number }
interface TypeRow { type: string; count: number }
interface ReplyRow { id: string | number; wamid: string; type: string; text: string | null; from_phone: string; is_opt_out: boolean; is_ignored: boolean; received_at: string; contact_id: string | null; contact_name: string | null; opt_out_check: (typeof OPT_OUT_CHECKS)[number] | null; opt_out_reason: string | null; interest: ReplyInterest | null; interest_reason: string | null }
