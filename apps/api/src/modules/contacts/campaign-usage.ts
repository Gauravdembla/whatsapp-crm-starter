import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contactCampaignUsage, contacts } from '@aoe/db';
import { toE164 } from '@aoe/normaliser';
import type { CampaignUsageKind } from '@aoe/shared';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { pgArray } from '../../lib/sql.js';
import { recordActivities } from './activities.js';
import { countContacts } from './counts.js';
import { campaignUsageResponse, freshCountResponse, markUsageBody, markUsageResponse, resetUsageBody, resetUsageResponse } from './schemas.js';

const CHUNK = 5_000;
const chunks = <T>(arr: T[], n: number): T[][] => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, (i + 1) * n));

/** Same predicate as the partial index `contacts_fresh_ix`: never-exported, unsuppressed leads with a phone. */
export const freshPredicate = () => and(
  eq(contacts.lifecycle, 'lead'), isNull(contacts.deletedAt), isNull(contacts.suppressedAt), isNull(contacts.lastWaExportAt), sql`${contacts.phoneE164} is not null`,
)!;

interface UsageRow { id: string | number; kind: CampaignUsageKind; batch_label: string | null; export_batch_id: string | null; campaign_id: string | null; used_at: string; waba_number: string | null; quality_rating: string | null; messaging_limit: string | null }

export function campaignUsageService(app: FastifyInstance) {
  const db = app.db;

  return {
    async forContact(contactId: string) {
      const [c] = await db.select({ count: contacts.waExportCount, lastAt: contacts.lastWaExportAt, batchLabel: contacts.waBatchLabel })
        .from(contacts).where(and(eq(contacts.id, contactId), isNull(contacts.deletedAt))).limit(1);
      if (!c) throw notFound('Contact');
      // The message WhatsApp delivered for this send says which WABA number reached the person; the
      // Sender log adds that number's rating and limit on the day.
      const res = await db.execute(sql`
        select u.id, u.kind, u.batch_label, u.export_batch_id, u.campaign_id, u.used_at,
               case when wc.display_phone is not null then '+' || regexp_replace(wc.display_phone, '\\D', '', 'g')
                    when em.phone_number_id is not null then 'id ' || em.phone_number_id end as waba_number,
               l.quality_rating, l.messaging_limit
        from contact_campaign_usage u
        left join lateral (
          select m.connection_id, m.phone_number_id, coalesce(m.sent_at, m.created_at) as at from external_messages m
          where m.contact_id = u.contact_id and coalesce(m.sent_at, m.created_at) between u.used_at - interval '6 hours' and u.used_at + interval '36 hours'
          order by abs(extract(epoch from coalesce(m.sent_at, m.created_at) - u.used_at)) limit 1
        ) em on true
        left join whatsapp_connections wc on wc.id = em.connection_id
        left join lateral (
          select quality_rating, messaging_limit from campaign_sender_log l
          where wc.display_phone is not null and l.waba_number = '+' || regexp_replace(wc.display_phone, '\\D', '', 'g')
            and l.campaign_date = (em.at at time zone 'Asia/Kolkata')::date
          order by l.campaign_at limit 1
        ) l on true
        where u.contact_id = ${contactId} order by u.used_at desc, u.id desc limit 100`);
      const rows = (res.rows as unknown as UsageRow[]).map((r) => ({
        id: Number(r.id), kind: r.kind, batchLabel: r.batch_label, exportBatchId: r.export_batch_id, campaignId: r.campaign_id, usedAt: new Date(r.used_at),
        wabaNumber: r.waba_number, wabaQualityRating: r.quality_rating, wabaMessagingLimit: r.messaging_limit,
      }));
      return { summary: c, rows };
    },

    /** Records one usage row per matched phone and bumps the denormalised counters; unmatched/invalid phones are reported back (first 100). */
    async mark(input: { phones: string[]; batchLabel: string; kind: CampaignUsageKind; usedAt?: Date }, req: FastifyRequest) {
      const usedAt = input.usedAt ?? new Date();
      const byE164 = new Map<string, string[]>();
      const invalid: string[] = [];
      for (const raw of input.phones) {
        const e = toE164(raw);
        if (!e) { invalid.push(raw); continue; }
        byE164.set(e, [...(byE164.get(e) ?? []), raw]);
      }
      const found = new Set<string>();
      let updated = 0;
      for (const group of chunks([...byE164.keys()], CHUNK)) {
        await db.transaction(async (tx) => {
          const rows = await tx.select({ id: contacts.id, phone: contacts.phoneE164 }).from(contacts).where(and(isNull(contacts.deletedAt), sql`${contacts.phoneE164} = any(${pgArray(group, 'text')})`));
          if (!rows.length) return;
          rows.forEach(r => found.add(r.phone!));
          const ids = rows.map(r => r.id);
          const inserted = await tx.insert(contactCampaignUsage).values(ids.map(contactId => ({ contactId, kind: input.kind, batchLabel: input.batchLabel, usedAt })))
            .onConflictDoNothing().returning({ contactId: contactCampaignUsage.contactId });
          if (!inserted.length) return;
          const touched = inserted.map(i => i.contactId);
          await tx.update(contacts).set({ waExportCount: sql`${contacts.waExportCount} + 1`, lastWaExportAt: usedAt, waBatchLabel: input.batchLabel }).where(sql`${contacts.id} = any(${pgArray(touched, 'uuid')})`);
          await recordActivities(tx, req, touched.map(contactId => ({ contactId, type: 'exported_to_campaign', title: `Exported to campaign batch ${input.batchLabel}`, data: { batchLabel: input.batchLabel, kind: input.kind }, occurredAt: usedAt })));
          updated += touched.length;
        });
      }
      const notFoundAll = [...invalid, ...[...byE164.entries()].filter(([e]) => !found.has(e)).flatMap(([, raws]) => raws)];
      await audit(db, req, { action: 'campaign_usage.mark', entityType: 'batch', entityId: input.batchLabel, changes: { after: { updated, notFound: notFoundAll.length, kind: input.kind } } });
      return { updated, notFound: notFoundAll.slice(0, 100), notFoundCount: notFoundAll.length };
    },

    /** Deletes usage rows with the label and recomputes count/last/label for every affected contact from what remains. */
    async reset(batchLabel: string, req: FastifyRequest) {
      const deleted = await db.delete(contactCampaignUsage).where(eq(contactCampaignUsage.batchLabel, batchLabel)).returning({ contactId: contactCampaignUsage.contactId });
      const ids = [...new Set(deleted.map(d => d.contactId))];
      let contactsUpdated = 0;
      for (const group of chunks(ids, CHUNK)) {
        const r = await db.execute(sql`
          update ${contacts} c set wa_export_count = s.cnt, last_wa_export_at = s.last_at, wa_batch_label = s.label
          from (
            select x.id, coalesce(u.cnt, 0)::int as cnt, u.last_at, u.label
            from unnest(${pgArray(group, 'uuid')}) as x(id)
            left join lateral (
              select count(*) as cnt, max(used_at) as last_at, (array_agg(batch_label order by used_at desc, id desc))[1] as label
              from ${contactCampaignUsage} where contact_id = x.id
            ) u on true
          ) s where c.id = s.id`);
        contactsUpdated += r.rowCount ?? 0;
      }
      await audit(db, req, { action: 'campaign_usage.reset', entityType: 'batch', entityId: batchLabel, changes: { before: { deleted: deleted.length, contactsUpdated } } });
      return { deleted: deleted.length, contactsUpdated };
    },

    async freshCount() {
      const r = await countContacts(db, { mode: 'estimate', where: freshPredicate() });
      return { count: r.count ?? 0, countIsExact: r.countIsExact };
    },
  };
}

const campaignUsageRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = campaignUsageService(app);
  const T = ['contacts:campaign-usage'];
  const read = app.requireScope('contacts:read');
  const write = app.requireScope('contacts:write');

  app.get('/contacts/fresh-count', { preHandler: read, schema: { tags: T, response: { 200: freshCountResponse } } }, async () => svc.freshCount());
  app.post('/contacts/campaign-usage/mark', { preHandler: write, schema: { tags: T, body: markUsageBody, response: { 200: markUsageResponse } } }, async (req) => svc.mark(req.body, req));
  app.post('/contacts/campaign-usage/reset', { preHandler: write, schema: { tags: T, body: resetUsageBody, response: { 200: resetUsageResponse } } }, async (req) => svc.reset(req.body.batchLabel, req));
  app.get('/contacts/:id/campaign-usage', { preHandler: read, schema: { tags: T, params: z.object({ id: z.string().uuid() }), response: { 200: campaignUsageResponse } } }, async (req) => svc.forContact(req.params.id));
};
export default campaignUsageRoutes;
