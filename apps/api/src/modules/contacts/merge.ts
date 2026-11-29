import { sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ContactLifecycle } from '@aoe/shared';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { emitEvent } from '../../lib/events.js';
import { recordActivities } from './activities.js';

/** Plain moves: contact_id is only a reference, so nothing can collide. */
const MOVE = ['payments', 'notes', 'activities', 'external_messages', 'inbound_messages', 'campaign_recipients', 'suppressions', 'batch_members'] as const;

/** Tables keyed partly by contact_id: move what the survivor lacks, drop the rest. */
const MOVE_IF_ABSENT: { table: string; same: string }[] = [
  { table: 'contact_tags', same: 's.tag_id = t.tag_id' },
  { table: 'enrolments', same: 's.course_id = t.course_id' },
  { table: 'contact_campaign_usage', same: "s.kind = t.kind and coalesce(s.batch_label, '') = coalesce(t.batch_label, '') and s.used_at = t.used_at" },
];

const RANK: Record<ContactLifecycle, number> = { lead: 0, webinar_lead: 1, customer: 2 };

interface Row {
  id: string; name: string | null; email: string | null; phone_e164: string | null; whatsapp_e164: string | null;
  phone_national: string | null; phone_country: string | null;
  lifecycle: ContactLifecycle; lead_source: string | null; primary_lead_source: string | null;
  personalised_attachment: string | null; owner_id: string | null; suppressed_at: Date | null;
  attributes: Record<string, unknown> | null; deleted_at: Date | null; created_at: Date;
}

export interface MergeResult {
  survivorId: string; mergedId: string;
  moved: Record<string, number>;
  filled: string[];
  lifecycleChanged: boolean;
  /** Whichever record the details were taken from — the customer, when one side is one. */
  authority: string;
}

/** Fields that follow whichever record is authoritative. Phone carries its parts with it. */
const OWNED = ['name', 'email', 'phone_e164', 'phone_national', 'phone_country', 'whatsapp_e164',
  'lead_source', 'primary_lead_source', 'personalised_attachment', 'owner_id'] as const;

/**
 * Folds `mergedId` into `survivorId` and soft-deletes the loser.
 *
 * The record further along the lifecycle is the source of truth: a customer's name, email and
 * number win over a lead's, whichever of the two is the survivor, because the customer record is
 * the one someone has actually transacted against. Where the authority has nothing, the other
 * record's value is kept rather than lost, and a discarded phone or email is preserved in
 * `attributes`. The partial unique indexes on email and phone skip deleted rows, so the survivor
 * can take an identity the duplicate was still holding a moment earlier.
 */
export function contactMergeService(app: FastifyInstance) {
  const db = app.db;

  const load = async (id: string): Promise<Row> => {
    const r = await db.execute(sql`select * from contacts where id = ${id}`);
    const row = (r.rows as unknown as Row[])[0];
    if (!row) throw notFound('Contact');
    if (row.deleted_at) throw badRequest('That contact is deleted');
    return row;
  };

  return {
    async merge(survivorId: string, mergedId: string, req: FastifyRequest): Promise<MergeResult> {
      if (survivorId === mergedId) throw badRequest('A contact cannot be merged into itself');
      const [survivor, loser] = await Promise.all([load(survivorId), load(mergedId)]);

      const moved: Record<string, number> = {};
      const authority = RANK[loser.lifecycle] > RANK[survivor.lifecycle] ? loser : survivor;
      const other = authority === survivor ? loser : survivor;
      const lifecycle = authority.lifecycle;
      const value = <K extends (typeof OWNED)[number]>(key: K) => authority[key] ?? other[key] ?? null;
      const filled = OWNED.filter((k) => value(k) !== survivor[k]);

      await db.transaction(async (tx) => {
        for (const table of MOVE) {
          const r = await tx.execute(sql`update ${sql.raw(table)} set contact_id = ${survivorId} where contact_id = ${mergedId} returning 1`);
          if (r.rows.length) moved[table] = r.rows.length;
        }
        for (const { table, same } of MOVE_IF_ABSENT) {
          const r = await tx.execute(sql`
            update ${sql.raw(table)} t set contact_id = ${survivorId}
            where t.contact_id = ${mergedId}
              and not exists (select 1 from ${sql.raw(table)} s where s.contact_id = ${survivorId} and ${sql.raw(same)})
            returning 1`);
          if (r.rows.length) moved[table] = r.rows.length;
          await tx.execute(sql`delete from ${sql.raw(table)} where contact_id = ${mergedId}`);
        }

        // Engagement is additive; the "last" timestamps take whichever is later.
        await tx.execute(sql`
          insert into contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at, last_inbound_at)
          select ${survivorId}, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at, last_inbound_at
          from contact_message_stats where contact_id = ${mergedId}
          on conflict (contact_id) do update set
            sent = contact_message_stats.sent + excluded.sent,
            delivered = contact_message_stats.delivered + excluded.delivered,
            read = contact_message_stats.read + excluded.read,
            failed = contact_message_stats.failed + excluded.failed,
            last_sent_at = greatest(contact_message_stats.last_sent_at, excluded.last_sent_at),
            last_delivered_at = greatest(contact_message_stats.last_delivered_at, excluded.last_delivered_at),
            last_read_at = greatest(contact_message_stats.last_read_at, excluded.last_read_at),
            last_failed_at = greatest(contact_message_stats.last_failed_at, excluded.last_failed_at),
            last_inbound_at = greatest(contact_message_stats.last_inbound_at, excluded.last_inbound_at)`);
        await tx.execute(sql`delete from contact_message_stats where contact_id = ${mergedId}`);

        await tx.execute(sql`
          insert into personal_information (contact_id, on_whatsapp, hub_logged_in, in_telegram_group, health, money, career, relationship, emotion, spirituality, remark, updated_by, updated_at)
          select ${survivorId}, on_whatsapp, hub_logged_in, in_telegram_group, health, money, career, relationship, emotion, spirituality, remark, updated_by, updated_at
          from personal_information where contact_id = ${mergedId}
          on conflict (contact_id) do nothing`);
        await tx.execute(sql`delete from personal_information where contact_id = ${mergedId}`);

        // The authority's own values sit on the row; whatever the other record held that is being
        // let go is kept beside them rather than dropped.
        const extra: Record<string, unknown> = { ...(other.attributes ?? {}), ...(authority.attributes ?? {}) };
        if (other.phone_e164 && other.phone_e164 !== value('phone_e164')) extra.merged_phone = other.phone_e164;
        if (other.email && other.email !== value('email')) extra.merged_email = other.email;

        // Freed first: the unique indexes on email and phone skip deleted rows.
        await tx.execute(sql`update contacts set deleted_at = now(), updated_at = now(),
          attributes = coalesce(attributes, '{}'::jsonb) || jsonb_build_object('merged_into', ${survivorId}::text)
          where id = ${mergedId}`);

        await tx.execute(sql`
          update contacts set
            lifecycle = ${lifecycle}::contact_lifecycle,
            name = ${value('name')}, email = ${value('email')},
            phone_e164 = ${value('phone_e164')}, phone_national = ${value('phone_national')}, phone_country = ${value('phone_country')},
            whatsapp_e164 = ${value('whatsapp_e164')},
            lead_source = ${value('lead_source')}, primary_lead_source = ${value('primary_lead_source')},
            personalised_attachment = ${value('personalised_attachment')}, owner_id = ${value('owner_id')},
            suppressed_at = least(suppressed_at, ${loser.suppressed_at}),
            attributes = ${JSON.stringify(extra)}::jsonb,
            wa_export_count = (select count(*)::int from contact_campaign_usage u where u.contact_id = ${survivorId} and u.kind = 'whatsapp_export'),
            last_wa_export_at = (select max(used_at) from contact_campaign_usage u where u.contact_id = ${survivorId} and u.kind = 'whatsapp_export'),
            updated_at = now()
          where id = ${survivorId}`);


        await recordActivities(tx, req, [{
          contactId: survivorId, type: 'custom', title: 'Merged a duplicate contact',
          description: [loser.name, loser.phone_e164, loser.email].filter(Boolean).join(' · ') || null,
          data: { mergedId, moved },
        }]);
        await audit(tx, req, { action: 'contact.merge', entityType: 'contact', entityId: survivorId, changes: { before: { mergedId }, after: { moved, filled, lifecycle } } });
      });

      await emitEvent(app, db, {
        type: 'contact.updated', aggregateType: 'contact', aggregateId: survivorId,
        payload: { id: survivorId, mergedId, moved }, actor: req.auth,
      });
      return {
        survivorId, mergedId, moved, filled: [...filled],
        lifecycleChanged: lifecycle !== survivor.lifecycle,
        authority: authority.id,
      };
    },
  };
}
