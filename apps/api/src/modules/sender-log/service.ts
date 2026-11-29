import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import type { senderLogRow } from './schemas.js';

interface Row { id: string; campaign_date: string; campaign_at: string | null; batch_id: string; campaign_name: string | null; waba_number: string; connection_id: string | null; connection_name: string | null; template_name: string | null; external_campaign_id: string | null; campaign_status: string | null; quality_rating: string | null; messaging_limit: string | null; crm_quality_rating: string | null; quality_captured_at: string | null; n: number; dl: number; rd: number; fl: number }

const MAX_DAYS = 92;

/** The WABA numbers used per campaign day, newest day first, batches in send order. */
export function senderLogService(app: FastifyInstance) {
  return {
    async list(q: { from: string; to: string }): Promise<{ rows: z.infer<typeof senderLogRow>[] }> {
      const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 + 1;
      if (!(days >= 1)) throw badRequest('"to" must not be before "from"');
      if (days > MAX_DAYS) throw badRequest(`At most ${MAX_DAYS} days at a time`);
      // One count per number per day (a number sends several batches), using the (connection, sent_at) index.
      const res = await app.db.execute(sql`
        with l as (select * from campaign_sender_log where campaign_date between ${q.from}::date and ${q.to}::date),
        pairs as (select distinct connection_id, campaign_date from l where connection_id is not null),
        counts as (
          select p.connection_id, p.campaign_date, x.* from pairs p cross join lateral (
            select count(*)::int as n, count(*) filter (where m.status in ('delivered', 'read'))::int as dl,
                   count(*) filter (where m.status = 'read')::int as rd, count(*) filter (where m.status = 'failed')::int as fl
            from external_messages m where m.connection_id = p.connection_id
              and m.sent_at >= (p.campaign_date::timestamp at time zone 'Asia/Kolkata') and m.sent_at < ((p.campaign_date + 1)::timestamp at time zone 'Asia/Kolkata')
          ) x
        )
        select l.id, l.campaign_date::text, l.campaign_at, l.batch_id, l.campaign_name, l.waba_number, l.connection_id, c.name as connection_name, l.template_name,
               l.external_campaign_id, l.campaign_status, l.quality_rating, l.messaging_limit, l.crm_quality_rating, l.quality_captured_at,
               coalesce(k.n, 0) as n, coalesce(k.dl, 0) as dl, coalesce(k.rd, 0) as rd, coalesce(k.fl, 0) as fl
        from l left join whatsapp_connections c on c.id = l.connection_id
        left join counts k on k.connection_id = l.connection_id and k.campaign_date = l.campaign_date
        order by l.campaign_date desc, l.campaign_at nulls last, l.sheet_row`);
      return {
        rows: (res.rows as unknown as Row[]).map((r) => ({
          id: r.id, campaignDate: r.campaign_date, campaignAt: r.campaign_at ? new Date(r.campaign_at) : null, batchId: r.batch_id, campaignName: r.campaign_name,
          wabaNumber: r.waba_number, connectionId: r.connection_id, connectionName: r.connection_name, templateName: r.template_name,
          externalCampaignId: r.external_campaign_id, campaignStatus: r.campaign_status, qualityRating: r.quality_rating, messagingLimit: r.messaging_limit, crmQualityRating: r.crm_quality_rating,
          numberMessages: r.n, numberDelivered: r.dl, numberRead: r.rd, numberFailed: r.fl,
          qualityCapturedAt: r.quality_captured_at ? new Date(r.quality_captured_at) : null,
        })),
      };
    },
  };
}
