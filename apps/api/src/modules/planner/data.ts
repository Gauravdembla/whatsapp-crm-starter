import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { contacts } from '@aoe/db';
import { NO_LEAD_SOURCE, WARM_PREFIX, WHATSAPP_ENQUIRIES, leadSourceLabel, warmToken } from '@aoe/shared';
import { pgArray } from '../../lib/sql.js';
import { WHATSAPP_ENQUIRY_MATCH, warmMatch } from '../audience/build.js';
import { readRegistrations } from '../webinar-yes/check.js';
import type { DataRow, PlanSettings } from './schemas.js';
import type { Rule } from './rules.js';

/** Registrations count for a run when the row was written within this long after the run was made. */
const REGISTRATION_WINDOW_HOURS = 40;
/** A run is judged once this old: its webinar's registration (11:45 next morning) has closed by then. */
const JUDGE_AFTER_HOURS = 12;
/** Runs this recent say how each data set registers. */
const HISTORY_DAYS = 14;
/** No single data set takes more than this share of the day unless a rule says so (4 Oct: largest was 7%). */
const MAX_SHARE = 0.1;
/**
 * A set proven only by a small test steps up to this many times what it was sent, not to everything it has.
 * 5 Oct 2026: sets stepped up 5x from a 1,000 test registered at a third of their test rate; 3x until a
 * second day confirms it.
 */
const STEP_UP = 3;
/** the owner (13 Oct 2026): sales first, registrations second. A sale counts for a set when the buyer was sent within this many days before paying. */
const SALES_WINDOW_DAYS = 60;
const SALE_WITHIN_DAYS = 7;
/** Sales from its own sends in the window that make a set proven, and the rate it must reach (1 sale per 20,000 sent); sends with no sale at all that rest it, whatever it registers. */
const PROVEN_SALES = 2;
const PROVEN_RATE = 0.05;
const NO_SALES_AFTER = 20_000;
const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');

/** One data set per WABA-<number> family and one for "no lead source", as the audience picker offers them. */
export const SET_KEY = sql`case
  when ${contacts.leadSource} like 'WABA-%' or ${contacts.primaryLeadSource} like 'WABA-%' then ${WHATSAPP_ENQUIRIES}
  when ${contacts.leadSource} is null and ${contacts.primaryLeadSource} is null then ${NO_LEAD_SOURCE}
  else coalesce(${contacts.leadSource}, ${contacts.primaryLeadSource}) end`;

export interface SetStats {
  source: string; contacts: number; available: number; payers: number; revenue90: number;
  /** Sent in runs old enough to have registrations, and in runs too new to judge yet. */
  sent: number; pending: number; registered: number; lastUsed: string | null;
  /** Sent in the last 60 days, and how many of those bought within 7 days of being sent. */
  sent60: number; sales60: number;
}

/** Who each data set can supply under the run's rules, its sales, and how it registered in recent runs. */
export async function dataStats(app: FastifyInstance, skipDays: number): Promise<{ stats: SetStats[]; runsCounted: number; since: Date | null; registrationsError: string | null }> {
  const since = sql`now() - ${sql.raw(String(Math.trunc(skipDays)))} * interval '1 day'`;
  const supply = await app.db.execute(sql`
    select src, count(*)::int as contacts, count(*) filter (where ok)::int as available from (
      select ${SET_KEY} as src,
        (${contacts.lifecycle} = 'lead' and ${contacts.suppressedAt} is null and ${contacts.phoneE164} is not null
          and (${contacts.name} is null or ${contacts.name} !~ '[^a-zA-Z .]')
          and not coalesce(${contacts.lastWaExportAt} >= ${since}, false) and not coalesce(s.last_sent_at >= ${since}, false)) as ok
      from ${contacts} left join contact_message_stats s on s.contact_id = ${contacts.id}
      where ${contacts.deletedAt} is null) t group by 1`);
  const sales = await app.db.execute(sql`
    select ${SET_KEY} as src, count(distinct p.contact_id)::int as payers,
      coalesce(sum(p.amount) filter (where p.paid_at > now() - interval '90 days'), 0)::float8 as revenue90
    from payments p join ${contacts} on ${contacts.id} = p.contact_id group by 1`);
  // Sales first (the owner, 13 Oct 2026): what each set's own sends brought in, from the CRM's payments.
  const recent = await app.db.execute(sql`
    with m as materialized (
      select ${SET_KEY} as src, m.contact_id, r.created_at::date as d
      from batch_runs r join batches b on b.run_id = r.id join batch_members m on m.batch_id = b.id join ${contacts} on ${contacts.id} = m.contact_id
      where r.status in ('ready', 'exported') and r.created_at > now() - ${sql.raw(String(SALES_WINDOW_DAYS))} * interval '1 day' and m.released_at is null)
    select src, count(*)::int as sent60,
      count(distinct contact_id) filter (where exists (select 1 from payments p where p.contact_id = m.contact_id and p.status = 'captured'
        and p.paid_at >= m.d and p.paid_at < m.d + ${sql.raw(String(SALE_WITHIN_DAYS))}))::int as sales60
    from m group by 1`);
  // 'ready' too: the 22 and 25 Sep runs went out from a CSV before the sheet export existed (and their people are stamped as sent).
  const runs = await app.db.execute(sql`select id, created_at from batch_runs where status in ('ready', 'exported') and created_at > now() - ${sql.raw(String(HISTORY_DAYS))} * interval '1 day' order by created_at`);
  const runRows = runs.rows as { id: string; created_at: string }[];
  const first = runRows[0] ? new Date(runRows[0].created_at) : null;
  let regs: { phone: string; at: Date }[] = [], registrationsError: string | null = null;
  // Without Master Leads Data the plan still stands on sales; the page says registrations are missing.
  if (first) try { regs = await readRegistrations(app, first); } catch (err) { registrationsError = (err as Error).message.slice(0, 300); }
  // A join on the mobile, not a per-person lookup: two weeks of runs is about 7 lakh people.
  const history = first ? await app.db.execute(sql`
    with regs as (select p, at from unnest(${pgArray(regs.map((r) => r.phone), 'text')}, ${pgArray(regs.map((r) => r.at.toISOString()), 'timestamptz')}) as r(p, at)),
    m as materialized (
      select r.created_at, ${SET_KEY} as src, ${contacts.phoneE164} as phone, m.contact_id,
        r.created_at < now() - ${sql.raw(String(JUDGE_AFTER_HOURS))} * interval '1 hour' as mature
      from batch_runs r join batches b on b.run_id = r.id join batch_members m on m.batch_id = b.id join ${contacts} on ${contacts.id} = m.contact_id
      where r.id = any(${pgArray(runRows.map((r) => r.id), 'uuid')}) and m.released_at is null),
    hit as (select distinct m.contact_id, m.created_at from m join regs g on g.p = m.phone
      and g.at >= m.created_at and g.at < m.created_at + ${sql.raw(String(REGISTRATION_WINDOW_HOURS))} * interval '1 hour' where m.mature)
    select m.src, count(*) filter (where m.mature)::int as sent, count(*) filter (where not m.mature)::int as pending,
      max(m.created_at)::date::text as last_used, count(h.contact_id)::int as registered
    from m left join hit h on h.contact_id = m.contact_id and h.created_at = m.created_at
    group by 1`) : { rows: [] };
  const by = new Map<string, SetStats>();
  const get = (src: string) => by.get(src) ?? by.set(src, { source: src, contacts: 0, available: 0, payers: 0, revenue90: 0, sent: 0, pending: 0, registered: 0, lastUsed: null, sent60: 0, sales60: 0 }).get(src)!;
  for (const r of recent.rows as { src: string; sent60: number; sales60: number }[]) Object.assign(get(r.src), { sent60: r.sent60, sales60: r.sales60 });
  for (const r of supply.rows as { src: string; contacts: number; available: number }[]) Object.assign(get(r.src), { contacts: r.contacts, available: r.available });
  for (const r of sales.rows as { src: string; payers: number; revenue90: number }[]) Object.assign(get(r.src), { payers: r.payers, revenue90: Number(r.revenue90) });
  for (const r of history.rows as { src: string; sent: number; pending: number; registered: number; last_used: string }[]) Object.assign(get(r.src), { sent: r.sent, pending: r.pending, registered: r.registered, lastUsed: r.last_used });
  return { stats: [...by.values()], runsCounted: runRows.length, since: first, registrationsError };
}

const perK = (n: number, of: number, min: number) => (of >= min ? (n * 1000) / of : null);

interface Scored { s: SetStats; reg: number | null; pay: number | null; sale: number | null; score: number; rules: Rule[] }

/** Sales from the set's own sends come first; registrations only break ties and pick tests (the owner, 13 Oct 2026). */
function tierOf(x: Scored, testSize: number): { tier: DataRow['tier']; why: string } {
  const { s, reg, pay, sale } = x;
  const saleText = s.sent60 ? `${fmt(s.sales60)} ${s.sales60 === 1 ? 'sale' : 'sales'} from ${fmt(s.sent60)} sent in 60 days${sale !== null ? ` (${sale.toFixed(2)} per 1,000)` : ''}` : null;
  const regText = reg !== null ? `${reg.toFixed(1)} registrations per 1,000 (${fmt(s.sent)} sent)` : null;
  const payText = pay !== null ? `${pay.toFixed(1)} payers per 1,000 all time${s.revenue90 ? ` · ₹${fmt(s.revenue90)} in 90 days` : ''}` : null;
  if (s.sales60 >= PROVEN_SALES && sale !== null && sale >= PROVEN_RATE) return { tier: 'proven', why: [saleText, regText].filter(Boolean).join(' · ') };
  if (s.sent60 >= NO_SALES_AFTER && s.sales60 === 0) return { tier: 'rest', why: `No sales from ${fmt(s.sent60)} sent in 60 days${regText ? `, whatever it registers (${regText})` : ''}` };
  if (pay !== null && ((s.payers >= 5 && pay >= 0.5) || (s.payers >= 2 && pay >= 2.5))) return { tier: 'sales', why: [payText, saleText].filter(Boolean).join(' · ') };
  if (reg !== null && reg < 2.5 && s.sales60 === 0) return { tier: 'rest', why: `Only ${regText}${saleText ? ` · ${saleText}` : ''}` };
  if (s.contacts >= 20_000 && (pay ?? 0) < 0.1 && s.sent60 === 0) return { tier: 'rest', why: `${fmt(s.payers)} payers in ${fmt(s.contacts)} people` };
  const untried = s.pending > 0 ? `In the run of ${s.lastUsed ?? 'the last day'} (${fmt(s.pending)} sent), registrations not in yet` : 'Not tried in recent runs';
  if (reg !== null && reg >= 5 && s.available >= Math.max(100, testSize / 2)) return { tier: 'test', why: `Registers well (${regText}) but ${s.sales60 ? saleText! : `no sale yet from ${fmt(s.sent60)} sent`}` };
  if (reg === null && s.available >= Math.max(100, testSize / 2)) return { tier: 'test', why: s.payers ? `${untried} · ${payText}` : untried };
  if (reg === null) return { tier: 'rest', why: `Small (${fmt(s.available)} left) and no sign of sales yet` };
  return { tier: 'rest', why: [regText, saleText].filter(Boolean).join(' · ') || 'No sign of sales yet' };
}

/**
 * the owner's way (4 Oct 2026): rules first; sets that register or sell are taken in full; untried sets get a
 * test; sets with a sales history share the rest by their sales; sets that do neither rest. No set takes
 * more than a tenth of the day unless it is proven or a rule says so.
 */
/**
 * How strong a set is, for sending order: the batches go out over four hours, so the best people are put in
 * the first batches (5 Oct 2026: the small sets that sell were last and went out minutes before the webinar).
 */
export const strengthOf = (r: Pick<DataRow, 'stats'> & { source?: string }) =>
  // People an earlier run never sent go first: they were picked for a day that did not reach them. Then the warm people.
  r.source?.startsWith('@run:') ? Number.MAX_SAFE_INTEGER : r.source?.startsWith(WARM_PREFIX) ? Number.MAX_SAFE_INTEGER - 1 : scoreOf(r.stats);
/** Sales from the set's own sends weigh most, then all-time payers, then registrations. */
const scoreOf = (s: { salesPer1000Sent?: number | null; payersPer1000: number | null; regPer1000: number | null; revenue90: number }) =>
  (s.salesPer1000Sent ?? 0) * 20 + (s.payersPer1000 ?? 0) * 0.5 + (s.regPer1000 ?? 0) * 0.1 + s.revenue90 / 50_000;

export function allocateData(stats: SetStats[], rules: Rule[], st: PlanSettings): DataRow[] {
  const cap = Math.round(st.total * MAX_SHARE);
  const scored: Scored[] = stats.filter((s) => s.available > 0).map((s) => {
    const reg = perK(s.registered, s.sent, 1000), pay = perK(s.payers, s.contacts, 200), sale = perK(s.sales60, s.sent60, 1000);
    return { s, reg, pay, sale, score: scoreOf({ salesPer1000Sent: sale, payersPer1000: pay, regPer1000: reg, revenue90: s.revenue90 }), rules: rules.filter((r) => r.kind === 'data' && r.target === s.source) };
  }).sort((a, b) => b.score - a.score || b.s.available - a.s.available);
  const rows: DataRow[] = [];
  const maxOf = new Map<string, number>();
  let left = st.total;
  const add = (x: Scored, take: number, tier: DataRow['tier'], reason: string) => {
    const max = x.rules.find((r) => r.action === 'max')?.value ?? undefined;
    if (max !== undefined) maxOf.set(x.s.source, max);
    const n = Math.max(0, Math.min(take, x.s.available, max ?? Number.MAX_SAFE_INTEGER, left));
    left -= n;
    rows.push({
      source: x.s.source, label: leadSourceLabel(x.s.source), available: x.s.available, suggested: n, take: n, use: n > 0, tier,
      reason: n === 0 && take > 0 && tier !== 'rule' && tier !== 'rest' ? `${reason.replace(/ · [^·]*$/, '')} · no room today: the day was full` : max !== undefined && take > max ? `${reason} · your max ${fmt(max)}` : reason,
      stats: { contacts: x.s.contacts, payers: x.s.payers, payersPer1000: x.pay, revenue90: x.s.revenue90, sent: x.s.sent, registered: x.s.registered, regPer1000: x.reg, lastUsed: x.s.lastUsed, sent60: x.s.sent60, sales60: x.s.sales60, salesPer1000Sent: x.sale },
      note: null,
    });
  };
  const pending: { x: Scored; tier: DataRow['tier']; why: string }[] = [];
  for (const x of scored) {
    const never = x.rules.find((r) => r.action === 'never');
    if (never) { add(x, 0, 'rule', `Your rule: never use${never.note ? ` (${never.note})` : ''}`); continue; }
    const always = x.rules.find((r) => r.action === 'always');
    if (always) { add(x, always.value ?? x.s.available, 'rule', `Your rule: always use${always.note ? ` (${always.note})` : ''}`); continue; }
    pending.push({ x, ...tierOf(x, st.testSize) });
  }
  // Tests come first, within the day's test budget (the owner, 13 Oct 2026: 5,000 a day kept for untried sets, so testing never
  // stops when the proven sets could fill the day), best-looking first.
  let testBudget = st.testBudget;
  for (const p of pending.filter((p) => p.tier === 'test')) {
    const n = Math.min(st.testSize, testBudget);
    if (n <= 0) { add(p.x, 0, 'test', `${p.why} · the day's test slots are full`); continue; }
    testBudget -= Math.min(n, p.x.s.available, left);
    add(p.x, n, 'test', `${p.why} · ${fmt(Math.min(n, p.x.s.available))} as a test`);
  }
  // Proven sets share the day best rate first, a tenth of the day each and no more than three times what they were sent
  // (13 Oct 2026: "take everything" had let a set with 4 sales from 1,03,000 sends swallow 90,000 of the day).
  for (const p of pending.filter((p) => p.tier === 'proven').sort((a, b) => (b.x.sale ?? 0) - (a.x.sale ?? 0))) {
    const step = Math.min(STEP_UP * p.x.s.sent60, cap);
    const n = Math.min(step, p.x.s.available);
    add(p.x, step, 'proven', `${p.why} · ${n < p.x.s.available ? `${fmt(n)} first (a tenth of the day, or three times what it was sent)` : `taking all ${fmt(n)} left`}`);
  }
  const sales = pending.filter((p) => p.tier === 'sales');
  const weight = (p: (typeof sales)[number]) => p.x.s.payers + p.x.s.revenue90 / 5_000;
  const totalWeight = sales.reduce((t, p) => t + weight(p), 0) || 1;
  const budget = left;
  for (const p of sales) add(p.x, Math.min(cap, Math.round((budget * weight(p)) / totalWeight)), 'sales', `${p.why} · share by sales`);
  // Still short: proven sets give more, best rate first, up to three times what they were sent, before any resting set is touched.
  const extra = new Map<string, number>();
  const topUp = (r: DataRow, limit: number) => {
    const more = Math.min(left, Math.min(r.available, limit, maxOf.get(r.source) ?? r.available) - r.take);
    if (more > 0) { r.take += more; r.suggested = r.take; left -= more; extra.set(r.source, (extra.get(r.source) ?? 0) + more); }
  };
  const provenRows = rows.filter((r) => r.tier === 'proven').sort((a, b) => (b.stats.salesPer1000Sent ?? 0) - (a.stats.salesPer1000Sent ?? 0));
  for (const r of provenRows) { if (left <= 0) break; topUp(r, STEP_UP * r.stats.sent60); }
  // Still short: sales sets give more, up to what they have, best first.
  for (const r of rows.filter((r) => r.tier === 'sales').sort((a, b) => (b.stats.payersPer1000 ?? 0) - (a.stats.payersPer1000 ?? 0))) {
    if (left <= 0) break;
    const more = Math.min(left, Math.min(r.available, maxOf.get(r.source) ?? r.available) - r.take);
    if (more > 0) { r.take += more; r.suggested = r.take; r.use = true; left -= more; }
    const max = maxOf.get(r.source);
    if (max !== undefined && r.take >= max && !r.reason.includes('your max')) r.reason += ` · your max ${fmt(max)}`;
  }
  // Still short: proven sets give everything they have, the ones with the most sales first.
  for (const r of [...provenRows].sort((a, b) => b.stats.sales60 - a.stats.sales60)) { if (left <= 0) break; topUp(r, r.available); }
  for (const [source, n] of extra) { const r = rows.find((x) => x.source === source)!; r.reason += ` · ${fmt(n)} more as the day was short`; }
  // Still short (13 Oct 2026: 63,000 of 1,00,000, every proven set exhausted under the 20-day rest): the day is filled
  // from the rested sets, best first, a tenth of the day each; if that is not enough, the best of them give more.
  // Sets that have ever sold come first among the fillers.
  const rest = pending.filter((p) => p.tier === 'rest').sort((a, b) => Number(b.x.s.payers > 0) - Number(a.x.s.payers > 0) || b.x.score - a.x.score);
  for (const p of rest) {
    if (left > 0) add(p.x, Math.min(cap, p.x.s.available), 'fill', `${p.why} · taken to fill the day: the better sets ran out`);
    else add(p.x, 0, 'rest', `${p.why} · resting`);
  }
  for (const r of rows.filter((r) => r.tier === 'fill')) {
    if (left <= 0) break;
    const more = Math.min(left, Math.min(r.available, maxOf.get(r.source) ?? r.available) - r.take);
    if (more > 0) { r.take += more; r.suggested = r.take; left -= more; }
  }
  return rows.sort((a, b) => Number(b.use) - Number(a.use) || b.take - a.take || b.available - a.available);
}

/**
 * People an earlier run (last 3 days) picked but never sent and released (7 Oct 2026): offered first, all of them,
 * as long as they still pass the run's rules.
 */
/** Released people of the last 3 days' runs who can be messaged now (`s` is their contact_message_stats row). */
const RELEASED_FROM = sql`batch_runs r join batches b on b.run_id = r.id join batch_members m on m.batch_id = b.id
    join ${contacts} on ${contacts.id} = m.contact_id left join contact_message_stats s on s.contact_id = ${contacts.id}`;
const releasedAvailable = (skipDays: number) => {
  const since = sql`now() - ${sql.raw(String(Math.trunc(skipDays)))} * interval '1 day'`;
  return sql`${contacts.lifecycle} = 'lead' and ${contacts.suppressedAt} is null and ${contacts.deletedAt} is null and ${contacts.phoneE164} is not null
      and (${contacts.name} is null or ${contacts.name} !~ '[^a-zA-Z .]')
      and not coalesce(${contacts.lastWaExportAt} >= ${since}, false) and not coalesce(s.last_sent_at >= ${since}, false)`;
};
const RELEASED_RECENT = sql`m.released_at is not null and r.created_at > now() - interval '3 days'`;

export async function releasedRows(app: FastifyInstance, skipDays: number): Promise<DataRow[]> {
  const r = await app.db.execute(sql`
    select r.id, coalesce(r.sheet_tab, r.label_suffix, '') as tab, count(distinct ${contacts.id}) filter (where ${releasedAvailable(skipDays)})::int as available
    from ${RELEASED_FROM} where ${RELEASED_RECENT} group by 1, 2`);
  return (r.rows as { id: string; tab: string; available: number }[]).filter((x) => x.available > 0).map((x) => ({
    source: `@run:${x.id}`, label: `Not sent on ${x.tab}`, available: x.available, suggested: x.available, take: x.available, use: true, tier: 'rule' as const,
    reason: `Picked for ${x.tab} but never sent (its numbers stopped), so released · all ${fmt(x.available)} first, in the first batches`,
    stats: { contacts: x.available, payers: 0, payersPer1000: null, revenue90: 0, sent: 0, registered: 0, regPer1000: null, lastUsed: null, sent60: 0, sales60: 0, salesPer1000Sent: null }, note: null,
  }));
}

/**
 * How many of the released people each data set also holds. The run takes them first as "Not sent on …", so a set
 * that counted them again came up short (7 Oct 2026: 12,515 of 1,00,000 were missing this way).
 */
export async function releasedOverlap(app: FastifyInstance, skipDays: number): Promise<Map<string, number>> {
  const r = await app.db.execute(sql`
    select ${contacts.leadSource} as ls, ${contacts.primaryLeadSource} as pls, count(distinct ${contacts.id})::int as n,
      count(distinct ${contacts.id}) filter (where ${WHATSAPP_ENQUIRY_MATCH})::int as wa
    from ${RELEASED_FROM} where ${RELEASED_RECENT} and ${releasedAvailable(skipDays)} group by 1, 2`);
  const out = new Map<string, number>();
  const add = (key: string, n: number) => { if (n) out.set(key, (out.get(key) ?? 0) + n); };
  for (const x of r.rows as { ls: string | null; pls: string | null; n: number; wa: number }[]) {
    if (x.ls === null && x.pls === null) add(NO_LEAD_SOURCE, x.n);
    if (x.ls !== null) add(x.ls, x.n);
    if (x.pls !== null && x.pls !== x.ls) add(x.pls, x.n);
    add(WHATSAPP_ENQUIRIES, x.wa);
  }
  return out;
}

/** Each set's available people less those the released group already takes. */
export const withoutReleased = (stats: SetStats[], overlap: Map<string, number>): SetStats[] =>
  stats.map((s) => { const n = overlap.get(s.source) ?? 0; return n ? { ...s, available: Math.max(0, s.available - n) } : s; });

/** Who a run may message: the run's own rules (lead, not suppressed, clean name, a mobile), not messaged in the last `days`. */
const messageableAfter = (days: number) => {
  const since = sql`now() - ${sql.raw(String(Math.trunc(days)))} * interval '1 day'`;
  return sql`${contacts.lifecycle} = 'lead' and ${contacts.suppressedAt} is null and ${contacts.deletedAt} is null and ${contacts.phoneE164} is not null
      and (${contacts.name} is null or ${contacts.name} !~ '[^a-zA-Z .]')
      and not coalesce(${contacts.lastWaExportAt} >= ${since}, false)
      and not exists (select 1 from contact_message_stats s where s.contact_id = ${contacts.id} and s.last_sent_at >= ${since})`;
};

/**
 * The warm row (the owner, 24 Oct 2026): pressed Yes or attended, rested `warmRestDays`, `warmShare` % of them. Also how many of
 * them each data set holds at the plan's own rest, so a set does not count them a second time and the run comes up short.
 */
export async function warmRows(app: FastifyInstance, st: PlanSettings): Promise<{ rows: DataRow[]; overlap: Map<string, number> }> {
  if (!st.warmYesDays && !st.warmAttendedDays) return { rows: [], overlap: new Map() };
  const token = warmToken(st.warmYesDays, st.warmAttendedDays);
  const match = warmMatch(token);
  const [r] = (await app.db.execute(sql`select count(*)::int as n from ${contacts} where ${match} and ${messageableAfter(st.warmRestDays)}`)).rows as { n: number }[];
  const available = r?.n ?? 0;
  const take = Math.round((available * st.warmShare) / 100);
  const rows: DataRow[] = available ? [{
    source: token, label: leadSourceLabel(token), available, suggested: take, take, use: take > 0, tier: 'rule',
    reason: `The warmest people, taken first: ${st.warmShare === 100 ? 'all' : `${st.warmShare}% of`} ${fmt(available)} not messaged in the last ${st.warmRestDays} ${st.warmRestDays === 1 ? 'day' : 'days'}`,
    stats: { contacts: available, payers: 0, payersPer1000: null, revenue90: 0, sent: 0, registered: 0, regPer1000: null, lastUsed: null, sent60: 0, sales60: 0, salesPer1000Sent: null }, note: null,
  }] : [];
  const o = await app.db.execute(sql`
    select ${contacts.leadSource} as ls, ${contacts.primaryLeadSource} as pls, count(*)::int as n, count(*) filter (where ${WHATSAPP_ENQUIRY_MATCH})::int as wa
    from ${contacts} where ${match} and ${messageableAfter(Math.max(st.skipDays, st.warmRestDays))} group by 1, 2`);
  const overlap = new Map<string, number>();
  const share = st.warmShare / 100;
  const add = (key: string, n: number) => { const v = Math.ceil(n * share); if (v) overlap.set(key, (overlap.get(key) ?? 0) + v); };
  for (const x of o.rows as { ls: string | null; pls: string | null; n: number; wa: number }[]) {
    if (x.ls === null && x.pls === null) add(NO_LEAD_SOURCE, x.n);
    if (x.ls !== null) add(x.ls, x.n);
    if (x.pls !== null && x.pls !== x.ls) add(x.pls, x.n);
    add(WHATSAPP_ENQUIRIES, x.wa);
  }
  return { rows, overlap };
}
