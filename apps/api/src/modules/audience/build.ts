import { sql, type SQL } from 'drizzle-orm';
import { batchMembers, batches, campaignRecipients, contactTags, contacts, tags } from '@aoe/db';
import { toE164 } from '@aoe/normaliser';
import { badRequest } from '../../lib/errors.js';
import { isUuid } from '../../lib/ids.js';
import { pgArray } from '../../lib/sql.js';
import type { FieldResolver } from '../custom-fields/registry.js';
import { compileFilter } from '../contacts/filter-compiler.js';
import { COOLDOWN_ENGAGED_WINDOW_DAYS, COOLDOWN_TIERS, NO_LEAD_SOURCE, RELEASED_RUN_PREFIX, WARM_PREFIX, WHATSAPP_ENQUIRIES, WHATSAPP_ENQUIRY_PREFIX, isLeadSourceGroup, parseWarmToken } from '@aoe/shared';
import { audienceInclude, type AudienceDefinition } from './schemas.js';

/** Never configurable: suppressed, deleted and mobile-less contacts are removed from every audience. */
export const SAFETY_RULES = sql`${contacts.deletedAt} is null and ${contacts.suppressedAt} is null and ${contacts.phoneE164} is not null`;

/** Matches `contacts_fresh_ix` once SAFETY_RULES is and-ed on: lead, never exported, never sent. */
const FRESH = sql`${contacts.lifecycle} = 'lead' and ${contacts.lastWaExportAt} is null`;

const days = (n: number) => sql`now() - ${sql.raw(String(Math.trunc(n)))} * interval '1 day'`;

/** Literal patterns, so the planner can use the partial indexes from migration 0028. */
export const NO_LEAD_SOURCE_MATCH = sql`(${contacts.leadSource} is null and ${contacts.primaryLeadSource} is null)`;
export const WHATSAPP_ENQUIRY_MATCH = sql`(${contacts.leadSource} like ${sql.raw(`'${WHATSAPP_ENQUIRY_PREFIX}%'`)} or ${contacts.primaryLeadSource} like ${sql.raw(`'${WHATSAPP_ENQUIRY_PREFIX}%'`)})`;

export const leadSourceValueMatch = (values: string[]): SQL => {
  const arr = pgArray(values, 'text');
  return sql`(${contacts.leadSource} = any(${arr}) or ${contacts.primaryLeadSource} = any(${arr}))`;
};

/** A released run's people: members it never sent and released (`@run:<id>`). */
export const releasedRunMatch = (token: string): SQL => {
  const id = token.slice(RELEASED_RUN_PREFIX.length);
  if (!isUuid(id)) throw badRequest(`Unknown data set ${token}`);
  return sql`exists (select 1 from ${batchMembers} rm join ${batches} rb on rb.id = rm.batch_id where rb.run_id = ${id} and rm.contact_id = ${contacts.id} and rm.released_at is not null)`;
};

/** Pressed Yes in the last `yesDays` days or attended a webinar in the last `attendedDays` days (`@warm:<yes>:<attended>`). */
export const warmMatch = (token: string): SQL => {
  const w = parseWarmToken(token);
  if (!w) throw badRequest(`Unknown data set ${token}`);
  const parts: SQL[] = [];
  if (w.yesDays) parts.push(sql`${contacts.id} in (select y.contact_id from webinar_yes_checks y where y.contact_id is not null and y.pressed_at >= now() - ${sql.raw(String(w.yesDays))} * interval '1 day')`);
  if (w.attendedDays) parts.push(sql`${contacts.id} in (select a.contact_id from zoom_attendance a join zoom_webinars zw on zw.id = a.webinar_id where a.contact_id is not null and coalesce(a.present, 0) > 0 and zw.webinar_date >= current_date - ${sql.raw(String(w.attendedDays))})`);
  return sql`(${sql.join(parts, sql` or `)})`;
};

/** The SQL for one group choice (GD Personal Lead, WhatsApp enquiries, a released run, warm people), or null for a plain lead source. */
export const groupMatch = (v: string): SQL | null =>
  v === NO_LEAD_SOURCE ? NO_LEAD_SOURCE_MATCH : v === WHATSAPP_ENQUIRIES ? WHATSAPP_ENQUIRY_MATCH : v.startsWith(RELEASED_RUN_PREFIX) ? releasedRunMatch(v) : v.startsWith(WARM_PREFIX) ? warmMatch(v) : null;

const leadSourceMatch = (values: string[]): SQL => {
  const real = values.filter((v) => !isLeadSourceGroup(v));
  const parts: SQL[] = real.length ? [leadSourceValueMatch(real)] : [];
  for (const v of values) { const g = groupMatch(v); if (g) parts.push(g); }
  return sql`(${sql.join(parts, sql` or `)})`;
};

const tagMatch = (values: string[]): SQL => {
  const ids = values.filter(isUuid);
  const byName = values.filter((v) => !isUuid(v)).map((v) => v.toLowerCase());
  const parts: SQL[] = [];
  if (byName.length) parts.push(sql`t.name_normalized = any(${pgArray(byName, 'text')})`);
  if (ids.length) parts.push(sql`t.id = any(${pgArray(ids, 'uuid')})`);
  return sql`exists (select 1 from ${contactTags} ct join ${tags} t on t.id = ct.tag_id
    where ct.contact_id = ${contacts.id} and (${sql.join(parts, sql` or `)}))`;
};

const campaignMatch = (ids: string[]): SQL =>
  sql`exists (select 1 from ${campaignRecipients} cr where cr.campaign_id = any(${pgArray(ids, 'uuid')}) and cr.contact_id = ${contacts.id})`;

const batchMatch = (labels: string[]): SQL =>
  sql`exists (select 1 from ${batchMembers} bm join ${batches} b on b.id = bm.batch_id
    where bm.contact_id = ${contacts.id} and b.label = any(${pgArray(labels, 'text')}))`;

/** Sources are OR-ed: matching any one of them puts the contact in the pool. */
function includeExpr(a: AudienceDefinition, resolver: FieldResolver): SQL {
  const i = a.include;
  const parts: SQL[] = [];
  if (i.allFresh) parts.push(FRESH);
  if (i.allLeads) parts.push(sql`${contacts.lifecycle} = 'lead'`);
  const sources = [...new Set([...i.leadSources, ...(i.leadSourceQuotas ?? []).map((x) => x.source)])];
  if (sources.length) parts.push(leadSourceMatch(sources));
  if (i.campaignIds.length) parts.push(campaignMatch(i.campaignIds));
  if (i.batchLabels.length) parts.push(batchMatch(i.batchLabels));
  if (i.tags.length) parts.push(tagMatch(i.tags));
  if (i.filter) parts.push(compileFilter(i.filter.where, resolver).where);
  if (i.contactIds.length) parts.push(sql`${contacts.id} = any(${pgArray(i.contactIds, 'uuid')})`);
  if (i.phones.length) {
    const e164 = [...new Set(i.phones.map((p) => toE164(p)).filter((p): p is string => !!p))];
    if (!e164.length) throw badRequest('None of the phone numbers could be normalised');
    parts.push(sql`${contacts.phoneE164} = any(${pgArray(e164, 'text')})`);
  }
  if (i.repliedInterestedDays !== null) parts.push(sql`${contacts.id} in (select m.contact_id from inbound_messages m where m.interest = 'interested' and m.contact_id is not null and m.received_at >= now() - ${sql.raw(String(i.repliedInterestedDays))} * interval '1 day')`);
  if (!parts.length) throw badRequest('Pick at least one audience source (fresh leads, lead sources, campaigns, batches, tags, a filter, contact ids or phones)');
  return parts.length === 1 ? sql`(${parts[0]!})` : sql`(${sql.join(parts, sql` or `)})`;
}

/** Excludes the operator chose, minus the two advisory ones, which are applied separately. */
function hardExcludes(a: AudienceDefinition): SQL[] {
  const e = a.exclude;
  const out: SQL[] = [];
  if (e.customers) out.push(sql`${contacts.lifecycle} <> 'customer'`);
  if (e.nameHasSpecialCharacters) out.push(sql`(${contacts.name} is null or ${contacts.name} !~ '[^a-zA-Z .]')`);
  if (e.leadSources.length) out.push(sql`not coalesce(${leadSourceMatch(e.leadSources)}, false)`);
  if (e.tags.length) out.push(sql`not ${tagMatch(e.tags)}`);
  if (e.campaignIds.length) out.push(sql`not ${campaignMatch(e.campaignIds)}`);
  return out;
}

export interface AudienceSql {
  /** include ∪ hard excludes — no safety rules, no advisory exclusions. */
  base: SQL;
  /** `base` plus the safety rules. */
  safeBase: SQL;
  /** What is actually reserved or sent: `safeBase` minus whichever advisory exclusions are on. */
  where: SQL;
  /** Boolean expressions for the two advisories, null when not configured. */
  recent: SQL | null;
  webinar: SQL | null;
  excludeRecent: boolean;
  excludeWebinar: boolean;
  recentDays: number | null;
  /** The recency advisory is the cooldown (tiers), not a fixed window. */
  cooldown: boolean;
  order: SQL;
}

/**
 * Put in a batch, or sent any WhatsApp message (wa.team automations and CRM campaigns land in
 * contact_message_stats), since `since`. The stats lookup is a primary-key probe per candidate row.
 */
const recentlyMessaged = (since: SQL): SQL => sql`(
  (${contacts.lastWaExportAt} is not null and ${contacts.lastWaExportAt} >= ${since})
  or exists (select 1 from contact_message_stats s where s.contact_id = ${contacts.id} and s.last_sent_at >= ${since}))`;

/**
 * The cooldown: a person is resting when our last message to them is inside their tier's gap, or
 * they have had the tier's ceiling of sends in the last 30 days. Engagement comes from
 * contact_message_stats (a primary-key probe per row); the 30-day count from contact_campaign_usage
 * through ccu_contact_ix. Someone never messaged has no last message and no sends, so is never resting.
 */
const cooldownResting = (): SQL => {
  const t = COOLDOWN_TIERS;
  const sends30 = sql`(select count(*) from contact_campaign_usage u where u.contact_id = ${contacts.id} and u.used_at >= now() - interval '30 days')`;
  const rest = (last: SQL, days: number, per30: number) => sql`(${last} >= now() - ${sql.raw(String(days))} * interval '1 day' or ${sends30} >= ${per30})`;
  const engaged = sql`(s.last_read_at >= now() - ${sql.raw(String(COOLDOWN_ENGAGED_WINDOW_DAYS))} * interval '1 day' or s.last_inbound_at >= now() - ${sql.raw(String(COOLDOWN_ENGAGED_WINDOW_DAYS))} * interval '1 day')`;
  const last = sql`greatest(${contacts.lastWaExportAt}, s.last_sent_at)`;
  return sql`coalesce((
    select case when ${engaged} then ${rest(last, t.engaged.days, t.engaged.per30)}
                when s.last_delivered_at is not null then ${rest(last, t.delivered.days, t.delivered.per30)}
                else ${rest(last, t.cold.days, t.cold.per30)} end
    from contact_message_stats s where s.contact_id = ${contacts.id}),
    ${rest(sql`${contacts.lastWaExportAt}`, t.cold.days, t.cold.per30)})`;
};

export function buildAudience(a: AudienceDefinition, resolver: FieldResolver): AudienceSql {
  const base = sql.join([includeExpr(a, resolver), ...hardExcludes(a)], sql` and `);
  const safeBase = sql`${base} and ${SAFETY_RULES}`;
  const cooldown = a.exclude.cooldown;
  const recentDays = cooldown ? null : a.exclude.recentlyContactedDays;
  const recent = cooldown ? cooldownResting() : recentDays === null ? null : recentlyMessaged(days(recentDays));
  const webinar = a.exclude.webinarTag === null ? null : sql`(${contacts.attributes} ->> 'webinar_tag' = ${a.exclude.webinarTag})`;
  const excludeRecent = recent !== null && !a.exclude.includeRecentlyContacted;
  const excludeWebinar = webinar !== null && !a.exclude.includeAlreadyRegistered;
  const extra: SQL[] = [];
  if (excludeRecent) extra.push(sql`not ${recent!}`);
  if (excludeWebinar) extra.push(sql`not coalesce(${webinar!}, false)`);
  const where = extra.length ? sql`${safeBase} and ${sql.join(extra, sql` and `)}` : safeBase;
  return { base, safeBase, where, recent, webinar, excludeRecent, excludeWebinar, recentDays, cooldown, order: orderBy(a.order) };
}

export function orderBy(order: AudienceDefinition['order']): SQL {
  if (order === 'random') return sql`random()`;
  if (order === 'newest_first') return sql`${contacts.createdAt} desc, ${contacts.id} desc`;
  // Longest since the last message, never-messaged first — which is what "waiting longest" means
  // to the operator. Before the send history was imported this could only fall back on created_at.
  return sql`${contacts.lastWaExportAt} asc nulls first, ${contacts.createdAt} asc`;
}

/** True when the definition asks for nothing but never-campaigned leads, the cheap indexed path. */
export const isPlainFresh = (a: AudienceDefinition): boolean => {
  const i = a.include;
  return i.allFresh && !i.leadSources.length && !i.campaignIds.length && !i.batchLabels.length && !i.tags.length
    && !i.filter && !i.contactIds.length && !i.phones.length && i.repliedInterestedDays === null;
};

/**
 * An audience with per-source quotas is filled as one sub-audience per source, each capped at its
 * own number. Without quotas there is a single segment carrying the audience's own limit.
 */
export interface AudienceSegment {
  source: string | null;
  cap: number | null;
  q: AudienceSql;
  /** Reserving stamps last_wa_export_at, so a segment that skips the recently messaged cannot pick the same person twice. */
  selfExcluding: boolean;
}

const segment = (source: string | null, cap: number | null, a: AudienceDefinition, reg: FieldResolver): AudienceSegment => ({
  source, cap, q: buildAudience(a, reg),
  selfExcluding: (a.exclude.cooldown || (a.exclude.recentlyContactedDays !== null && a.exclude.recentlyContactedDays > 0)) && !a.exclude.includeRecentlyContacted,
});

/** The chosen sources without the recently-messaged skip, as top-up takes them. */
export const topUpSources = (a: AudienceDefinition): AudienceDefinition =>
  ({ ...a, topUp: false, exclude: { ...a.exclude, includeRecentlyContacted: true } });

/** All other leads, with the audience's own exclusions and skip, minus the sources already taken. */
export function topUpRest(a: AudienceDefinition): AudienceDefinition {
  const sources = [...a.include.leadSources, ...(a.include.leadSourceQuotas ?? []).map((q) => q.source)];
  return {
    ...a, topUp: false, limit: null,
    include: { ...audienceInclude.parse({}), allLeads: true },
    exclude: { ...a.exclude, leadSources: [...new Set([...a.exclude.leadSources, ...sources])] },
  };
}

/**
 * An audience with per-source quotas is filled as one sub-audience per source, each capped at its
 * own number. Without quotas there is a single segment carrying the audience's own limit. Top-up
 * appends one uncapped segment of all other leads; the caller stops at the overall limit.
 */
export function audienceSegments(a: AudienceDefinition, reg: FieldResolver): AudienceSegment[] {
  const base = a.topUp ? topUpSources(a) : a;
  const all = base.include.leadSourceQuotas ?? [];
  // A data set set to 0 contributes nobody; it never becomes an uncapped segment.
  const quotas = all.filter((q) => q.limit > 0);
  const main = all.length
    ? quotas.map((quota) => segment(quota.source, quota.limit, { ...base, limit: quota.limit, include: { ...base.include, leadSources: [quota.source], leadSourceQuotas: [] } }, reg))
    : [segment(null, a.topUp ? null : (a.limit ?? null), base, reg)];
  return a.topUp ? [...main, segment(null, null, topUpRest(a), reg)] : main;
}
