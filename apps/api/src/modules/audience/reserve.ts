import { sql, type SQL } from 'drizzle-orm';
import { contacts } from '@aoe/db';
import type { AudienceSql } from './build.js';

export interface PickOptions {
  /** Extra projected columns, e.g. the campaign merge context. */
  extraSelect?: SQL;
  /** Anti-join keeping a run or campaign from picking the same contact twice. */
  notAlready?: SQL | null;
}

/**
 * One lockable chunk of the audience. `FOR UPDATE SKIP LOCKED` is what stops two operators
 * reserving the same contact: the loser skips the row instead of blocking on it.
 */
export const pickChunk = (q: AudienceSql, n: number, o: PickOptions = {}): SQL => sql`
  select ${contacts.id} as id, ${contacts.phoneE164} as phone_e164, ${contacts.name} as name, ${contacts.email} as email${o.extraSelect ? sql`, ${o.extraSelect}` : sql``}
  from ${contacts}
  where ${q.where}${o.notAlready ? sql` and ${o.notAlready}` : sql``}
  order by ${q.order}
  limit ${n} for update skip locked`;

/**
 * A lead-source or past-campaign audience stays true after being reserved, unlike `allFresh`, so
 * without this the same contacts would be handed out on every chunk.
 */
export const notInRun = (runId: string): SQL =>
  sql`not exists (select 1 from batch_members bm join batches b on b.id = bm.batch_id where b.run_id = ${runId} and bm.contact_id = ${contacts.id})`;

export const notInCampaign = (campaignId: string): SQL =>
  sql`not exists (select 1 from campaign_recipients cr where cr.campaign_id = ${campaignId} and cr.contact_id = ${contacts.id})`;

/** Denormalisation + usage row written in the same transaction as the reservation. */
export const markUsed = (label: SQL, usage: { kind: 'whatsapp_export' | 'campaign_send'; campaignId?: string }) => sql`
  upd as (
    update contacts set wa_export_count = wa_export_count + 1, last_wa_export_at = now(), wa_batch_label = ${label}
    from picked where contacts.id = picked.id
  ), usage as (
    insert into contact_campaign_usage (contact_id, kind, batch_label, campaign_id)
    select id, ${usage.kind}, ${label}, ${usage.campaignId ?? null}::uuid from picked
    on conflict do nothing
  )`;
