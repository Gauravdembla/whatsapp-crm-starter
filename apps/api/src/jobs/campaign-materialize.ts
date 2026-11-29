import { eq, sql, type SQL } from 'drizzle-orm';
import { campaignStats, campaigns, contacts } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { normalisePhone } from '@aoe/normaliser';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS, enqueueFinalize, enqueuePump } from '../lib/messaging-queues.js';
import type { CampaignRow } from '../modules/campaigns/service.js';
import { pgArray } from '../lib/sql.js';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { iterateTargetIds, resolveTarget } from '../modules/contacts/service.js';
import type { FilterNode } from '../modules/contacts/schemas.js';
import { audienceSegments, buildAudience } from '../modules/audience/build.js';
import { audienceDefinition } from '../modules/audience/schemas.js';
import { markUsed, notInCampaign, pickChunk } from '../modules/audience/reserve.js';

const CHUNK = 10_000;
const FRESH_CHUNK = 5_000;

/** Promoted attribution columns + jsonb attributes, exposed to {{contact.cf.<key>}}. */
const CF_EXPR = sql`c.attributes || jsonb_strip_nulls(jsonb_build_object(
  'lead_source', c.lead_source, 'primary_lead_source', c.primary_lead_source, 'utm_source', c.utm_source, 'utm_medium', c.utm_medium,
  'utm_campaign', c.utm_campaign, 'utm_content', c.utm_content, 'utm_term', c.utm_term, 'clid_type', c.clid_type, 'clid_value', c.clid_value,
  'agency', c.agency, 'city', c.city))`;
/** Same projection, qualified by table rather than the `c` alias, for the unaliased audience query. */
const CF_EXPR_T = sql`${contacts.attributes} || jsonb_strip_nulls(jsonb_build_object(
  'lead_source', ${contacts.leadSource}, 'primary_lead_source', ${contacts.primaryLeadSource}, 'utm_source', ${contacts.utmSource}, 'utm_medium', ${contacts.utmMedium},
  'utm_campaign', ${contacts.utmCampaign}, 'utm_content', ${contacts.utmContent}, 'utm_term', ${contacts.utmTerm}, 'clid_type', ${contacts.clidType}, 'clid_value', ${contacts.clidValue},
  'agency', ${contacts.agency}, 'city', ${contacts.city}))`;
export const FRESH_PREDICATE = sql`c.lifecycle = 'lead' and c.deleted_at is null and c.suppressed_at is null and c.last_wa_export_at is null and c.phone_e164 is not null`;

const needsCf = (c: CampaignRow) => JSON.stringify([c.bodyParams, c.headerParam, c.buttonParams]).includes('contact.cf.');
const ctxExpr = (c: CampaignRow, batchLabel: SQL) => sql`jsonb_build_object('batch', jsonb_build_object('label', ${batchLabel})) || ${needsCf(c) ? sql`jsonb_build_object('cf', ${CF_EXPR})` : sql`'{}'::jsonb`}`;
const suppressedExpr = sql`(c.suppressed_at is not null or s.id is not null)`;
const statusExpr = sql`case when ${suppressedExpr} then 'skipped' else 'queued' end::recipient_status`;
const errorTitleExpr = sql`case when ${suppressedExpr} then 'suppressed' end`;

type Inserter = (app: FastifyInstance, c: CampaignRow) => Promise<number>;

interface ChunkResult { inserted: number; n: number; mx: string | number | null }
const chunkResult = (r: { rows: unknown[] }): ChunkResult => (r.rows[0] as ChunkResult | undefined) ?? { inserted: 0, n: 0, mx: null };

const fromBatch: Inserter = async (app, c) => {
  const batchId = c.audienceRef['batchId'] as string;
  let last = '', total = 0;
  for (;;) {
    const { inserted, n, mx } = chunkResult(await app.db.execute(sql`
      with src as (
        select bm.contact_id, bm.phone_e164, bm.name, bm.email, b.label from batch_members bm join batches b on b.id = bm.batch_id
        where bm.batch_id = ${batchId} and bm.phone_e164 > ${last} order by bm.phone_e164 limit ${CHUNK}
      ), ins as (
        insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status, error_title)
        select ${c.id}, src.contact_id, src.phone_e164, src.name, src.email, ${ctxExpr(c, sql`src.label`)}, ${statusExpr}, ${errorTitleExpr}
        from src left join contacts c on c.id = src.contact_id left join suppressions s on s.phone_e164 = src.phone_e164
        on conflict do nothing returning 1
      )
      select (select count(*) from ins)::int as inserted, count(*)::int as n, max(phone_e164) as mx from src`));
    total += inserted;
    if (n < CHUNK || mx == null) break;
    last = String(mx);
  }
  return total;
};

const fromContactIds: Inserter = async (app, c) => {
  const ids = c.audienceRef['contactIds'] as string[];
  let total = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const r = await app.db.execute(sql`
      insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status, error_title)
      select ${c.id}, c.id, c.phone_e164, c.name, c.email, ${ctxExpr(c, sql`c.wa_batch_label`)}, ${statusExpr}, ${errorTitleExpr}
      from contacts c left join suppressions s on s.phone_e164 = c.phone_e164
      where c.id = any(${pgArray(chunk)}::uuid[]) and c.deleted_at is null and c.phone_e164 is not null
      on conflict do nothing returning id`);
    total += r.rows.length;
  }
  return total;
};

const fromPhones: Inserter = async (app, c) => {
  const phones = c.audienceRef['phones'] as { phone: string; name?: string; email?: string }[];
  const seen = new Set<string>();
  const rows: { phone: string; name: string | null; email: string | null; valid: boolean }[] = [];
  for (const p of phones) {
    const n = normalisePhone(p.phone);
    const key = n.ok ? n.value!.e164 : p.phone.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push({ phone: key, name: p.name ?? null, email: p.email ?? null, valid: n.ok });
  }
  let total = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const r = await app.db.execute(sql`
      insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status, error_title)
      select ${c.id}, c.id, v.phone, coalesce(v.name, c.name), coalesce(v.email, c.email), ${ctxExpr(c, sql`c.wa_batch_label`)},
        case when not v.valid then 'skipped' when ${suppressedExpr} then 'skipped' else 'queued' end::recipient_status,
        case when not v.valid then 'invalid_phone' when ${suppressedExpr} then 'suppressed' end
      from unnest(${pgArray(chunk.map((x) => x.phone))}::text[], ${pgArray(chunk.map((x) => x.name))}::text[], ${pgArray(chunk.map((x) => x.email))}::text[], ${pgArray(chunk.map((x) => x.valid))}::boolean[]) as v(phone, name, email, valid)
      left join contacts c on c.phone_e164 = v.phone and c.deleted_at is null
      left join suppressions s on s.phone_e164 = v.phone
      on conflict do nothing returning id`);
    total += r.rows.length;
  }
  return total;
};

const fromParentFailed: Inserter = async (app, c) => {
  const parentId = c.audienceRef['parentCampaignId'] as string;
  const codes = (c.audienceRef['errorCodes'] as number[] | undefined) ?? null;
  const codeFilter = codes?.length ? sql`and error_code = any(${pgArray(codes)}::int[])` : sql``;
  let last = 0, total = 0;
  for (;;) {
    const { inserted, n, mx } = chunkResult(await app.db.execute(sql`
      with src as (
        select id, contact_id, phone_e164, name, email, merge_context from campaign_recipients
        where campaign_id = ${parentId} and status = 'failed' and id > ${last} ${codeFilter} order by id limit ${CHUNK}
      ), ins as (
        insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status, error_title)
        select ${c.id}, src.contact_id, src.phone_e164, src.name, src.email, coalesce(src.merge_context, '{}'::jsonb), ${statusExpr}, ${errorTitleExpr}
        from src left join contacts c on c.id = src.contact_id left join suppressions s on s.phone_e164 = src.phone_e164
        on conflict do nothing returning 1
      )
      select (select count(*) from ins)::int as inserted, count(*)::int as n, max(id)::int as mx from src`));
    total += inserted;
    if (n < CHUNK || mx == null) break;
    last = Number(mx);
  }
  return total;
};

/** Reserves fresh leads (never exported/sent), recording usage and denormalised columns in the same transaction per chunk. */
const fromAllFresh: Inserter = async (app, c) => {
  const wanted = c.audienceRef['count'] as number;
  let total = 0;
  while (total < wanted) {
    const n = Math.min(FRESH_CHUNK, wanted - total);
    const got = await app.db.transaction(async (tx) => {
      const r = await tx.execute(sql`
        with picked as (
          select c.id, c.phone_e164, c.name, c.email, ${CF_EXPR} as cf from contacts c
          where ${FRESH_PREDICATE} order by c.created_at, c.id limit ${n} for update skip locked
        ), upd as (
          update contacts set wa_export_count = wa_export_count + 1, last_wa_export_at = now(), wa_batch_label = ${c.name}
          from picked where contacts.id = picked.id
        ), usage as (
          insert into contact_campaign_usage (contact_id, kind, batch_label, campaign_id) select id, 'campaign_send', ${c.name}, ${c.id} from picked
        )
        insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status)
        select ${c.id}, id, phone_e164, name, email, jsonb_build_object('batch', jsonb_build_object('label', ${c.name}::text)) || ${needsCf(c) ? sql`jsonb_build_object('cf', cf)` : sql`'{}'::jsonb`}, 'queued' from picked
        on conflict do nothing returning id`);
      return r.rows.length;
    });
    total += got;
    if (got < n) break;
  }
  return total;
};

/** Filter audience: `audienceRef.filter = { where }` compiled by the contacts module; ids stream in 10k chunks into `fromContactIds`. */
const fromFilter: Inserter = async (app, c) => {
  const filter = c.audienceRef['filter'] as { where?: FilterNode } | undefined;
  if (!filter?.where) { app.log.warn({ campaignId: c.id }, 'filter audience without a where clause'); return 0; }
  const resolver = await customFieldRegistry(app).load();
  const predicate = resolveTarget({ where: filter.where }, resolver);
  let total = 0;
  for await (const ids of iterateTargetIds(app.db, predicate, CHUNK)) total += await fromContactIds(app, { ...c, audienceRef: { contactIds: ids } });
  return total;
};

/**
 * Audience definition: the same object the preview counts and a batch run reserves from. Contacts
 * are locked with FOR UPDATE SKIP LOCKED and their usage recorded, so a person reached again from a
 * past campaign or batch shows up as used on the next run — which is the intent.
 */
const fromAudience: Inserter = async (app, c) => {
  const parsed = audienceDefinition.safeParse(c.audienceRef['audience']);
  if (!parsed.success) { app.log.warn({ campaignId: c.id }, 'audience audience without a valid definition'); return 0; }
  const a = parsed.data;
  const segments = audienceSegments(a, await customFieldRegistry(app).load());
  const wanted = a.limit ?? segments.reduce((sum, s) => sum + (s.cap ?? Number.MAX_SAFE_INTEGER), 0);
  let total = 0, empty = 0, seg = 0, segTaken = 0;
  while (total < wanted && seg < segments.length) {
    const s = segments[seg]!;
    const room = s.cap === null ? wanted - total : Math.min(wanted - total, s.cap - segTaken);
    if (room <= 0) { seg++; segTaken = 0; empty = 0; continue; }
    const q = s.q;
    const n = Math.min(FRESH_CHUNK, room);
    const got = await app.db.transaction(async (tx) => {
      const r = await tx.execute(sql`
        with picked as (${pickChunk(q, n, { extraSelect: sql`${CF_EXPR_T} as cf`, notAlready: notInCampaign(c.id) })}),
        ${markUsed(sql`${c.name}`, { kind: 'campaign_send', campaignId: c.id })}
        insert into campaign_recipients (campaign_id, contact_id, phone_e164, name, email, merge_context, status)
        select ${c.id}, id, phone_e164, name, email, jsonb_build_object('batch', jsonb_build_object('label', ${c.name}::text)) || ${needsCf(c) ? sql`jsonb_build_object('cf', cf)` : sql`'{}'::jsonb`}, 'queued' from picked
        on conflict do nothing returning id`);
      return r.rows.length;
    });
    total += got; segTaken += got;
    if (got > 0) { empty = 0; continue; }
    // A short chunk only means rows were locked elsewhere; two empty ones mean this segment is spent.
    if (++empty >= 2) { seg++; segTaken = 0; empty = 0; }
  }
  return total;
};

const INSERTERS: Record<CampaignRow['audienceType'], Inserter> = {
  batch: fromBatch, contact_ids: fromContactIds, phones: fromPhones, parent_failed: fromParentFailed, all_fresh: fromAllFresh,
  filter: fromFilter, audience: fromAudience,
};

/** Resolves the audience into campaign_recipients (idempotent: unique per campaign+phone) and kicks the connection pump. */
export async function materializeCampaign(app: FastifyInstance, campaignId: string): Promise<number> {
  const [c] = await app.db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!c || c.status !== 'running') { app.log.info({ campaignId, status: c?.status }, 'campaign.materialize: skipped'); return 0; }
  const inserted = await INSERTERS[c.audienceType](app, c);
  const [s] = await app.db.select({ total: campaignStats.total, queued: campaignStats.queued }).from(campaignStats).where(eq(campaignStats.campaignId, c.id)).limit(1);
  app.log.info({ campaignId, inserted, total: s?.total ?? 0 }, 'campaign.materialize done');
  if ((s?.queued ?? 0) > 0) await enqueuePump(app, c.connectionId); else await enqueueFinalize(app, c.id);
  return inserted;
}

registerJob<{ campaignId: string }>({
  queue: QUEUES.campaignMaterialize, options: MESSAGING_QUEUE_OPTIONS[QUEUES.campaignMaterialize],
  async handler(app, jobs) { for (const j of jobs) await materializeCampaign(app, j.data.campaignId); },
});
