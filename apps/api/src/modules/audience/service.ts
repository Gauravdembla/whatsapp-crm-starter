import type { FastifyInstance } from 'fastify';
import { sql, type SQL } from 'drizzle-orm';
import { contacts, type Db } from '@aoe/db';
import { isStatementTimeout, pgArray } from '../../lib/sql.js';
import { customFieldRegistry } from '../custom-fields/registry.js';
import { estimateRows } from '../contacts/counts.js';
import { NO_LEAD_SOURCE, LEAD_SOURCE_GROUPS, WHATSAPP_ENQUIRIES, isLeadSourceGroup } from '@aoe/shared';
import { NO_LEAD_SOURCE_MATCH, WHATSAPP_ENQUIRY_MATCH } from './build.js';
import { groupMatch, buildAudience, leadSourceValueMatch, topUpRest, topUpSources, type AudienceSql } from './build.js';
import { badRequest } from '../../lib/errors.js';
import type { AudienceDefinition, AudiencePreviewDto } from './schemas.js';
import type { z } from 'zod';
import type { leadSourcesQuery } from './schemas.js';

/**
 * The preview counts every row of an audience up to `poolCap`. A bigger one is counted from a
 * seeded random sample of about that size, so the figures are fair and the same on every read.
 * Mutable only so tests can use a small cap.
 */
export const previewLimits = { poolCap: 250_000 };
const SAMPLE_SEED = 7;
const SAFETY_TIMEOUT_MS = 2_000;
const LEAD_SOURCE_TIMEOUT_MS = 15_000;
/** The values barely move between imports, so the whole list is held briefly rather than re-scanned. */
const LEAD_SOURCE_CACHE_MS = 60_000;
let leadSourceCache: { rows: { value: string; count: number; primaryCount: number; label: string }[]; until: number } | null = null;

const fmt = (n: number) => n.toLocaleString('en-IN');
const int = (v: unknown) => Number(v ?? 0);

interface Bucket { label: string; expr: SQL }

/** Recency histogram edges: the operator's own window first, then the standard 7 / 30-day marks. */
function buckets(windowDays: number | null): Bucket[] {
  const edges = [...new Set([windowDays ?? 3, 7, 30])].filter((d) => d > 0).sort((a, b) => a - b);
  const ago = (d: number) => sql`now() - ${sql.raw(String(d))} * interval '1 day'`;
  const out: Bucket[] = [];
  let prev = 0;
  for (const e of edges) {
    const lower = prev === 0 ? sql`true` : sql`lx < ${ago(prev)}`;
    out.push({ label: prev === 0 ? `0-${e} days` : `${prev + 1}-${e} days`, expr: sql`(lx >= ${ago(e)} and ${lower})` });
    prev = e;
  }
  out.push({ label: `${prev}+ days`, expr: sql`(lx is not null and lx < ${ago(prev)})` });
  out.push({ label: 'never', expr: sql`lx is null` });
  return out;
}

/** The later of a batch reservation and any WhatsApp send, the same "last messaged" the recency advisory uses. */
const LAST_MESSAGED = sql`greatest(${contacts.lastWaExportAt}, (select s.last_sent_at from contact_message_stats s where s.contact_id = ${contacts.id}))`;

interface PoolRow {
  pool_rows: number; recent_count: number; webinar_count: number; both_count: number;
  by_lead_source: { value: string; count: number }[] | null;
  [bucket: string]: unknown;
}

async function poolAggregate(db: Db, q: AudienceSql, bs: Bucket[], samplePct: number | null): Promise<PoolRow> {
  const bucketCols = bs.map((b, i) => sql`count(*) filter (where ${b.expr})::int as ${sql.raw(`b${i}`)}`);
  const r = await db.execute(sql`
    with pool as (
      select ${contacts.leadSource} as ls, ${contacts.primaryLeadSource} as pls, ${LAST_MESSAGED} as lx,
        coalesce(${q.recent ?? sql`false`}, false) as recent, coalesce(${q.webinar ?? sql`false`}, false) as webinar
      from ${contacts} ${samplePct === null ? sql`` : sql`tablesample bernoulli (${sql.raw(samplePct.toFixed(6))}) repeatable (${sql.raw(String(SAMPLE_SEED))})`}
      where ${q.safeBase} ${samplePct === null ? sql`limit ${sql.raw(String(previewLimits.poolCap))}` : sql``}
    )
    select count(*)::int as pool_rows,
      count(*) filter (where recent)::int as recent_count,
      count(*) filter (where webinar)::int as webinar_count,
      count(*) filter (where recent and webinar)::int as both_count,
      ${sql.join(bucketCols, sql`, `)},
      (select coalesce(json_agg(x), '[]'::json) from (
        select coalesce(ls, pls) as value, count(*)::int as count from pool
        where coalesce(ls, pls) is not null group by 1 order by 2 desc, 1 asc limit 25) x) as by_lead_source
    from pool`);
  return r.rows[0] as PoolRow;
}

/** Counted off three tiny partial indexes, so the 2M-row heap is never touched. */
async function safetyCounts(db: Db, base: SQL): Promise<{ suppressed: number; noMobile: number; deleted: number }> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = ${sql.raw(String(SAFETY_TIMEOUT_MS))}`);
      const r = await tx.execute(sql`select
        (select count(*) from ${contacts} where ${base} and ${contacts.suppressedAt} is not null and ${contacts.deletedAt} is null and ${contacts.phoneE164} is not null)::int as suppressed,
        (select count(*) from ${contacts} where ${base} and ${contacts.phoneE164} is null and ${contacts.deletedAt} is null)::int as no_mobile,
        (select count(*) from ${contacts} where ${base} and ${contacts.deletedAt} is not null)::int as deleted`);
      const row = r.rows[0] as { suppressed: number; no_mobile: number; deleted: number };
      return { suppressed: int(row.suppressed), noMobile: int(row.no_mobile), deleted: int(row.deleted) };
    });
  } catch (e) {
    if (isStatementTimeout(e)) return { suppressed: 0, noMobile: 0, deleted: 0 };
    throw e;
  }
}

/**
 * How many each quota'd data set can actually supply, counted in one pass. A contact matching two
 * chosen sources is credited to its own lead source first, so no one is counted twice.
 */
/**
 * What each chosen data set can supply under the audience's rules, counted per data set (each up to the
 * pool cap). One count over all sets stopped at the cap in total, so with 2.5 lakh+ chosen the sets
 * counted last read as nearly empty (4 Oct 2026: 306 shown for a set with 85,764).
 */
async function quotaCounts(db: Db, base: AudienceSql, quotas: { source: string; limit: number }[]) {
  const real = quotas.map(q => q.source).filter(s => !isLeadSourceGroup(s));
  const arr = pgArray(real, 'text');
  const cap = sql.raw(String(previewLimits.poolCap));
  // A group counts only people not already credited to a data set chosen by name.
  const group = async (match: SQL) => int((await db.execute(sql`
    select count(*)::int as n from (select 1 from ${contacts} where ${base.where} and ${match}
      ${real.length ? sql`and not coalesce(${leadSourceValueMatch(real)}, false)` : sql``} limit ${cap}) t`)).rows[0]?.n as number);
  const found = new Map<string, number>();
  for (const q of quotas) { const g = groupMatch(q.source); if (g) found.set(q.source, await group(g)); }
  if (!real.length) return quotas.map(q => ({ source: q.source, quota: q.limit, available: found.get(q.source) ?? 0 }));
  const r = await db.execute(sql`
    select s.src, (
      select count(*)::int from (
        select 1 from ${contacts}
        where ${base.where}
          and (${contacts.leadSource} = s.src or ${contacts.primaryLeadSource} = s.src)
          and (case when ${contacts.leadSource} = any(${arr}) then ${contacts.leadSource} else ${contacts.primaryLeadSource} end) = s.src
        limit ${cap}
      ) t
    ) as available
    from unnest(${arr}) as s(src)`);
  for (const x of r.rows as unknown as { src: string; available: number }[]) found.set(x.src, int(x.available));
  return quotas.map(q => ({ source: q.source, quota: q.limit, available: found.get(q.source) ?? 0 }));
}

const SUPPLY_TTL_MS = 120_000;
const supplyCache = new Map<string, { at: number; supply: Map<string, number> }>();
/** For tests, whose data changes between previews of the same data sets. */
export const clearSupplyCache = () => supplyCache.clear();

/** Exact when the audience fits under the cap; otherwise a sample sized from the planner's estimate. */
async function countPool(db: Db, q: AudienceSql, bs: Bucket[]): Promise<{ pool: PoolRow; samplePct: number | null }> {
  const cap = previewLimits.poolCap;
  const pct = (est: number) => Math.min(100, (cap / Math.max(est, cap)) * 100);
  const est = await estimateRows(db, q.safeBase);
  if (est <= cap) {
    const pool = await poolAggregate(db, q, bs, null);
    if (int(pool.pool_rows) < cap) return { pool, samplePct: null };
  }
  // A planner estimate can run low; never sample less than the cap's share of what we know is there.
  const samplePct = pct(Math.max(est, cap * 2));
  return { pool: await poolAggregate(db, q, bs, samplePct), samplePct };
}

export function audienceService(app: FastifyInstance) {
  const db = app.db;

  /**
   * What each data set can supply does not depend on the numbers typed beside them, so it is kept for
   * two minutes per set of data sets and rules: typing in the boxes no longer recounts ~10 lakh rows.
   */
  async function supplyFor(a: AudienceDefinition, quotas: { source: string; limit: number }[]) {
    const key = JSON.stringify({ s: quotas.map((q) => q.source).sort(), e: a.exclude, i: { ...a.include, leadSourceQuotas: [], leadSources: [] } });
    const hit = supplyCache.get(key);
    let supply = hit && Date.now() - hit.at < SUPPLY_TTL_MS ? hit.supply : null;
    if (!supply) {
      const base = await compile({ ...a, limit: null, include: { ...a.include, leadSources: quotas.map(x => x.source), leadSourceQuotas: [] } });
      supply = new Map((await quotaCounts(db, base, quotas)).map((r) => [r.source, r.available]));
      if (supplyCache.size > 200) supplyCache.clear();
      supplyCache.set(key, { at: Date.now(), supply });
    }
    return quotas.map((q) => ({ source: q.source, quota: q.limit, available: supply!.get(q.source) ?? 0 }));
  }

  async function compile(a: AudienceDefinition): Promise<AudienceSql> {
    return buildAudience(a, await customFieldRegistry(app).load());
  }

  /**
   * Top-up is two counts: the chosen sources whatever their last message, and all other leads with
   * the skip applied. The first fills the run, the second tops it up to the limit.
   */
  async function preview(a: AudienceDefinition): Promise<AudiencePreviewDto> {
    if (!a.topUp) return previewOne(a);
    if (a.limit === null) throw badRequest('Top up needs a total: say how many people in all');
    const startedAt = Date.now();
    const [sources, rest] = await Promise.all([previewOne({ ...topUpSources(a), limit: null }), previewOne(topUpRest(a))]);
    const fromSources = Math.min(sources.selected, a.limit);
    const fromTopUp = Math.min(rest.total, a.limit - fromSources);
    const advisories = [
      // The sources are taken whatever their last message, so only the top-up's recency advisory applies;
      // its toggle sets includeRecentlyContacted, which the top-up then honours.
      ...sources.advisories.filter((x) => x.code === 'already_registered_for_webinar'),
      ...rest.advisories.filter((x) => x.code === 'recently_contacted').map((x) => ({
        ...x, message: a.exclude.cooldown ? `Top up skips ${fmt(x.count)} other leads resting under the cooldown rules` : `Top up skips ${fmt(x.count)} other leads messaged in the last ${x.days ?? 0} day${x.days === 1 ? '' : 's'}`,
      })),
    ];
    if (fromSources + fromTopUp < a.limit) {
      advisories.push({ code: 'short_of_limit', count: a.limit - fromSources - fromTopUp, excludedNow: false,
        message: `Only ${fmt(fromSources + fromTopUp)} can be found; you asked for ${fmt(a.limit)}` });
    }
    return {
      ...sources, total: sources.selected + rest.total, selected: fromSources + fromTopUp, limit: a.limit, order: a.order,
      countIsExact: sources.countIsExact && rest.countIsExact, advisories,
      topUp: { fromSources, fromTopUp, topUpAvailable: rest.total },
      tookMs: Date.now() - startedAt,
    };
  }

  async function previewOne(a: AudienceDefinition): Promise<AudiencePreviewDto> {
    const startedAt = Date.now();
    const q = await compile(a);
    const bs = buckets(q.recentDays);
    // With quotas the audience is one capped slice per data set; what each set can supply is counted
    // alongside the pool rather than after it (it was ~half of a 3.5 s preview on 4 Oct 2026).
    const quotas = a.include.leadSourceQuotas ?? [];
    const perSourceP = quotas.length ? supplyFor(a, quotas) : Promise.resolve([]);
    const [{ pool, samplePct }, safety, perSource] = await Promise.all([countPool(db, q, bs), safetyCounts(db, q.base), perSourceP]);
    const capped = samplePct !== null;
    const up = (n: number) => Math.round(int(n) * (capped ? 100 / samplePct : 1));

    const recentCount = up(pool.recent_count);
    const webinarCount = up(pool.webinar_count);
    let total = up(pool.pool_rows);
    if (q.excludeRecent) total -= recentCount;
    if (q.excludeWebinar) total -= webinarCount;
    if (q.excludeRecent && q.excludeWebinar) total += up(pool.both_count);
    total = Math.max(0, total);
    // The count is the sum of the slices, each no bigger than what that source can actually supply.
    const quotaSelected = perSource.reduce((sum, r) => sum + Math.min(r.available, r.quota), 0);
    const selected = quotas.length
      ? (a.limit === null ? quotaSelected : Math.min(quotaSelected, a.limit))
      : (a.limit === null ? total : Math.min(total, a.limit));

    const advisories: AudiencePreviewDto['advisories'] = [];
    if (q.recent && recentCount > 0) {
      advisories.push({
        code: 'recently_contacted', count: recentCount, days: q.recentDays,
        message: q.cooldown
          ? `${fmt(recentCount)} of these are resting under the cooldown rules (3 days if they read or replied, 10 if delivered but unread, 30 if no sign of life; at most 8 / 4 / 2 sends in 30 days)`
          : `${fmt(recentCount)} of these were messaged in the last ${q.recentDays} day${q.recentDays === 1 ? '' : 's'}`,
        excludedNow: q.excludeRecent,
      });
    }
    if (q.webinar && webinarCount > 0) {
      advisories.push({
        code: 'already_registered_for_webinar', count: webinarCount, webinarTag: a.exclude.webinarTag,
        message: `${fmt(webinarCount)} of these have already registered for ${a.exclude.webinarTag}`,
        excludedNow: q.excludeWebinar,
      });
    }
    for (const r of perSource) {
      if (r.available < r.quota) {
        advisories.push({
          code: 'short_of_limit', count: r.quota - r.available,
          message: `${r.source} can supply ${fmt(r.available)} of the ${fmt(r.quota)} you asked for`, excludedNow: false,
        });
      }
    }
    if (!quotas.length && a.limit !== null && total < a.limit) {
      advisories.push({
        code: 'short_of_limit', count: a.limit - total,
        message: `Only ${fmt(total)} contacts match; you asked for ${fmt(a.limit)}`, excludedNow: false,
      });
    }

    return {
      total, selected, countIsExact: !capped, order: a.order, limit: a.limit, advisories,
      breakdown: {
        byLeadSource: perSource.length
          ? perSource.map((r) => ({ value: r.source, count: Math.min(r.available, r.quota), available: r.available }))
          : (pool.by_lead_source ?? []).map((r) => ({ value: r.value, count: up(r.count) })),
        byRecency: bs.map((b, i) => ({ bucket: b.label, count: up(int(pool[`b${i}`])) })),
        alreadyRegisteredForWebinar: webinarCount,
        removedBySafetyRules: safety,
      },
      topUp: null,
      tookMs: Date.now() - startedAt,
    };
  }

  /**
   * Distinct values come from a loose index scan (one index descent per value, not a table scan);
   * the per-value counts are index-only and therefore ignore soft deletes, which are negligible.
   */
  /**
   * One grouped index-only scan per column beats walking 1,900 distinct values with a correlated
   * count each: that took longer than the statement timeout, and the picker came back empty.
   * Soft deletes are not filtered out, so the scan stays index-only; they are negligible here.
   */
  async function leadSources(qs: z.infer<typeof leadSourcesQuery>) {
    const like = qs.q ? `%${qs.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    const cached = leadSourceCache;
    const rows = cached && Date.now() < cached.until ? cached.rows : await (async () => {
      const r = await db.transaction(async (tx) => {
        await tx.execute(sql`set local statement_timeout = ${sql.raw(String(LEAD_SOURCE_TIMEOUT_MS))}`);
        const values = await tx.execute(sql`
          select value,
                 coalesce(sum(cnt) filter (where src = 'ls'), 0)::int as count,
                 coalesce(sum(cnt) filter (where src = 'pls'), 0)::int as primary_count
          from (
            select lead_source as value, 'ls' as src, count(*) as cnt from contacts where lead_source is not null group by 1
            union all
            select primary_lead_source, 'pls', count(*) from contacts where primary_lead_source is not null group by 1
          ) t
          group by value`);
        const g = await tx.execute(sql`select
          (select count(*) from ${contacts} where ${NO_LEAD_SOURCE_MATCH} and ${contacts.deletedAt} is null)::int as none,
          (select count(*) from ${contacts} where ${WHATSAPP_ENQUIRY_MATCH} and ${contacts.deletedAt} is null)::int as wa`);
        return { values, g: g.rows[0] as { none: number; wa: number } };
      });
      const groupCount: Record<string, number> = { [NO_LEAD_SOURCE]: int(r.g.none), [WHATSAPP_ENQUIRIES]: int(r.g.wa) };
      const fresh = [
        ...LEAD_SOURCE_GROUPS.map((x) => ({ value: x.value, count: groupCount[x.value] ?? 0, primaryCount: 0, label: x.label })),
        ...(r.values.rows as unknown as { value: string; count: number; primary_count: number }[])
          .map((x) => ({ value: x.value, count: int(x.count), primaryCount: int(x.primary_count), label: x.value })),
      ];
      leadSourceCache = { rows: fresh, until: Date.now() + LEAD_SOURCE_CACHE_MS };
      return fresh;
    })();
    const needle = like ? qs.q!.toLowerCase() : null;
    const groupsFirst = (v: string) => (v.startsWith('@') ? 0 : 1);
    const data = (needle ? rows.filter(r => r.label.toLowerCase().includes(needle)) : rows)
      .sort((a, b) => groupsFirst(a.value) - groupsFirst(b.value) || (b.count + b.primaryCount) - (a.count + a.primaryCount) || a.value.localeCompare(b.value))
      .slice(0, qs.limit)
      .map((r) => ({ value: r.value, count: r.count, primaryCount: r.primaryCount }));
    return { data, countIsExact: true };
  }

  return { preview, compile, leadSources };
}
