import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { getGoogleSheetsClient, SHEETS_API } from '../../lib/google-sheets.js';
import { getFetch } from '../../lib/http.js';
import { columnOf } from '../sheet-sync/import.js';
import { wabaNumber } from '../sheet-sync/senders.js';
import type { PlanSettings, WabaRow } from './schemas.js';
import type { Rule } from './rules.js';
import { bmDailyCap } from '../waba-numbers/state.js';

export const WABA_DETAILS_TAB = 'WABA Details';
const HISTORY_DAYS = 14;
const MIN_DELIVERED = 0.85;
const SPARES = 10;
const DAY_MS = 86_400_000;

export interface PoolNumber {
  number: string; limit: string | null; platform: string | null;
  /** From the WABA numbers registry (sheet + live Meta); absent when the pool comes from the batch file's WABA Details tab. */
  bm?: string | null; quality?: string | null; qualitySource?: 'meta' | 'sheet' | null; sheetQuality?: string | null; excludedReason?: string | null;
}
export interface NumberHistory {
  number: string; lastUsed: string; daysUsed: number; rating: string | null; limit: string | null; sent: number; delivered: number; read: number;
  /** Batches it sent on the target day itself (a morning run before an evening plan). */ batchesToday: number;
  /** lastUsed is the day another plan has it for, not a day it sent. */ planned?: boolean;
}
/**
 * `logMissingFor`: days the CRM saw batches go out but the sender log has no rows for (not synced yet).
 * `plannedNext`: numbers another plan has for the day after the target day, with that day.
 */
export interface HistoryResult { history: NumberHistory[]; logMissingFor: string[]; plannedNext: Map<string, string> }
/** A connection that sent this many messages in a day ran campaign batches that day (8 Oct 2026: the 36 senders all sent 580+, every other number under 35). */
const BATCH_SIGNAL = 500;
/** A day counts as a campaign day only when this many numbers crossed BATCH_SIGNAL (9 Oct 2026: one LEC channel sent 600 reminders and looked like a campaign day). */
const CAMPAIGN_DAY_SENDERS = 3;
/** Days the sender log lacks are mentioned only this close to the webinar: the rotation turns on yesterday and the day before. */
const NOTE_DAYS = 3;

const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/**
 * The WABA numbers in "WABA Details" with their limit and platform. Only those columns are read: the tab
 * also holds each number's access token, which never enters the CRM.
 */
export async function readPool(app: FastifyInstance): Promise<PoolNumber[]> {
  const client = await getGoogleSheetsClient(app);
  const token = await client.getAccessToken();
  const get = async (ranges: string[]) => {
    const q = ranges.map((r) => `ranges=${encodeURIComponent(`'${WABA_DETAILS_TAB}'!${r}`)}`).join('&');
    const res = await getFetch()(`${SHEETS_API}/${encodeURIComponent(client.config.spreadsheetId)}/values:batchGet?${q}&valueRenderOption=FORMATTED_VALUE`,
      { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Reading "${WABA_DETAILS_TAB}" failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { valueRanges: { values?: unknown[][] }[] }).valueRanges.map((v) => (v.values ?? []).map((r) => r.map((c) => String(c ?? '').trim())));
  };
  const [head] = await get(['1:1']);
  const header = head?.[0] ?? [];
  const num = columnOf(header, /^wabano$/, /^(waba)?number$/), lim = columnOf(header, /^wabalimit$/, /^limit$/), plat = columnOf(header, /^wabaplatform$/, /^platform$/);
  if (num === -1) throw new Error(`"${WABA_DETAILS_TAB}" needs a "WABA No" column in row 1`);
  const cols = [num, lim, plat].map((i) => (i === -1 ? null : `${letter(i)}2:${letter(i)}`));
  const got = await get(cols.filter((c): c is string => c !== null));
  const col = (i: number) => { const k = cols.slice(0, i).filter(Boolean).length; return cols[i] ? got[k]! : []; };
  const [nums, lims, plats] = [col(0), col(1), col(2)];
  const out = new Map<string, PoolNumber>();
  nums.forEach((r, i) => {
    const n = wabaNumber(r[0] ?? '');
    if (n && !out.has(n)) out.set(n, { number: n, limit: lims[i]?.[0] || null, platform: plats[i]?.[0] || null });
  });
  return [...out.values()];
}

/**
 * Each number's sends in the two weeks before the target day: the sender log (Setup WA.Team Campaigns, synced by hand)
 * and, so the rotation is right even before that sync (8 Oct 2026: a plan built at 05:44 took 4 of yesterday's numbers
 * as fresh), the batches the CRM itself saw go out through wa.team's status callbacks.
 */
export async function numberHistory(app: FastifyInstance, targetDate: string, planId: string | null = null): Promise<HistoryResult> {
  const days = sql.raw(String(HISTORY_DAYS));
  const r = await app.db.execute(sql`
    with l as (select * from campaign_sender_log where campaign_date >= ${targetDate}::date - ${days} and campaign_date <= ${targetDate}::date),
    big as (select connection_id, (sent_at at time zone 'Asia/Kolkata')::date as d from external_messages
            where sent_at >= (${targetDate}::date - ${days})::timestamp at time zone 'Asia/Kolkata' and sent_at < least(now(), (${targetDate}::date + 1)::timestamp at time zone 'Asia/Kolkata')
              and connection_id is not null group by 1, 2 having count(*) >= ${BATCH_SIGNAL}),
    e as (
      select '+' || regexp_replace(c.display_phone, '\\D', '', 'g') as waba_number, big.d as campaign_date, big.connection_id
      from big join whatsapp_connections c on c.id = big.connection_id and c.display_phone is not null
      where big.d in (select d from big group by d having count(*) >= ${CAMPAIGN_DAY_SENDERS})),
    used as (select waba_number, campaign_date, connection_id from l union select waba_number, campaign_date, connection_id from e),
    last as (select distinct on (waba_number) waba_number, campaign_date, connection_id from used order by waba_number, campaign_date desc, connection_id nulls last),
    cnt as (select waba_number, count(distinct campaign_date)::int as days from used group by 1),
    lr as (select distinct on (waba_number) waba_number, quality_rating, messaging_limit from l order by waba_number, campaign_date desc, quality_captured_at desc nulls last),
    missing as (select array_agg(distinct campaign_date::text) as days from e where campaign_date not in (select campaign_date from l))
    select last.waba_number as number, last.campaign_date::text as last_used, cnt.days, lr.quality_rating as rating, lr.messaging_limit as lim, k.*, (select days from missing) as log_missing,
      (select count(*)::int from l where l.waba_number = last.waba_number and l.campaign_date = ${targetDate}::date) as log_today
    from last join cnt using (waba_number) left join lr using (waba_number)
    left join lateral (
      select count(*)::int as sent, count(*) filter (where m.status in ('delivered', 'read'))::int as delivered, count(*) filter (where m.status = 'read')::int as read
      from external_messages m where last.connection_id is not null and m.connection_id = last.connection_id
        and m.sent_at >= (last.campaign_date::timestamp at time zone 'Asia/Kolkata') and m.sent_at < ((last.campaign_date + 1)::timestamp at time zone 'Asia/Kolkata')) k on true`);
  const rows = r.rows as { number: string; last_used: string; days: number; rating: string | null; lim: string | null; sent: number | null; delivered: number | null; read: number | null; log_missing: string[] | null; log_today: number }[];
  const planned = await plannedElsewhere(app, targetDate, planId);
  return {
    // Sends on the target day itself (a morning run before an evening plan) count as today's batches: the log's rows, else the messages seen.
    history: withPlanned(rows.map((x) => ({ number: x.number, lastUsed: x.last_used, daysUsed: x.days, rating: x.rating, limit: x.lim, sent: x.sent ?? 0, delivered: x.delivered ?? 0, read: x.read ?? 0,
      batchesToday: x.last_used === targetDate ? (x.log_today || Math.ceil((x.sent ?? 0) / 1000)) : 0 })), planned.filter((p) => p.day < targetDate)),
    // Only recent days are worth a note: the log began on 3 Oct 2026, and the rotation turns on yesterday and the day before.
    logMissingFor: (rows[0]?.log_missing ?? []).filter((d) => d >= dayBefore(targetDate, NOTE_DAYS)).sort(),
    plannedNext: new Map(planned.filter((p) => p.day > targetDate).map((p) => [p.number, p.day])),
  };
}

interface PlannedUse { number: string; day: string }

/**
 * The numbers the other live plans (ready or used) chose, for today (IST) up to the day after the target day
 * (29 Oct 2026: plans made three days ahead did not see each other and gave the same numbers two days running).
 */
async function plannedElsewhere(app: FastifyInstance, targetDate: string, planId: string | null): Promise<PlannedUse[]> {
  const r = await app.db.execute(sql`
    select distinct w->>'number' as number, p.target_date::text as day
    from planner_plans p cross join lateral jsonb_array_elements(p.waba_rows) w
    where p.status in ('ready', 'used') and p.deleted_at is null and p.id is distinct from ${planId}::uuid
      and p.target_date >= (now() at time zone 'Asia/Kolkata')::date and p.target_date <= ${targetDate}::date + 1 and p.target_date <> ${targetDate}::date
      and (w->>'use')::boolean and coalesce((w->>'batches')::int, 0) > 0
    order by 2`);
  return r.rows as unknown as PlannedUse[];
}

/** A planned day counts as a day the number sent: it moves lastUsed forward and adds a day used, as a real send would. */
function withPlanned(history: NumberHistory[], planned: PlannedUse[]): NumberHistory[] {
  const by = new Map(history.map((h) => [h.number, { ...h }]));
  for (const { number, day } of planned) {
    const h = by.get(number);
    if (!h) by.set(number, { number, lastUsed: day, daysUsed: 1, rating: null, limit: null, sent: 0, delivered: 0, read: 0, batchesToday: 0, planned: true });
    else if (day > h.lastUsed) Object.assign(h, { lastUsed: day, daysUsed: h.daysUsed + 1, planned: true });
  }
  return [...by.values()];
}

const dayBefore = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const limitRank = (l: string | null) => ({ UNLIMITED: 4, '100K': 3, '10K': 2, '2K': 1 } as Record<string, number>)[(l ?? '').toUpperCase()] ?? 0;
/** the owner (20 Oct 2026): a VS1 number rated RED carries at most this many batches a day; GREEN ones get the usual allowance. */
const VS1_RED_BATCHES = 2;
/** the owner (21 Oct 2026): a day's pick holds at most this many GREEN numbers; the rest of the day goes on RED ones (YELLOW never sends). */
const MAX_GREEN_NUMBERS = 5;
/** the owner (21 Oct 2026): VS1 was unbanned the day before; at most this many of its numbers a day for now. */
const MAX_VS1_NUMBERS = 3;
/** the owner (3 Nov 2026): BM11 is back after its 29 Oct ban, slowly: only its GREEN numbers send, never RED ones, at most 4 batches (campaigns) each. */
const GREEN_ONLY_BMS: Record<string, number> = { BM11: 4 };
/** A 2K number cannot take three 1,000-message batches in a day. */
const limitBatches = (l: string | null, batchSize: number) => { const m = /^(\d+)K$/i.exec(l ?? ''); return m ? Math.floor((Number(m[1]) * 1000) / batchSize) : Number.MAX_SAFE_INTEGER; };

/**
 * the owner's rules (6 Oct 2026). Never: ❌ / PENDING / not connected / his "never" rule. First fresh GREEN numbers
 * (4 batches), then rested GREEN (4), then rested RED (3 at most, after at least a day's rest; YELLOW rests until GREEN).
 * A number that sent yesterday, or is planned for the next day, never sends: the run is cut instead (the owner, 29 Oct 2026).
 * Each BM sends at most 75% of its daily limit.
 */
export function allocateWaba(pool: PoolNumber[], history: NumberHistory[], rules: Rule[], st: PlanSettings, plannedNext: ReadonlyMap<string, string> = new Map()): WabaRow[] {
  const needed = Math.ceil(st.total / st.batchSize);
  const yesterday = dayBefore(st.targetDate, 1), twoDays = dayBefore(st.targetDate, 2);
  const hist = new Map(history.map((h) => [h.number, h]));
  const poolBy = new Map(pool.map((p) => [p.number, p]));
  const numbers = [...new Set([...pool.map((p) => p.number), ...history.map((h) => h.number)])];
  const rows = numbers.map((n): WabaRow & { group: number; rank: number } => {
    const h = hist.get(n), p = poolBy.get(n);
    const limit = p?.limit ?? h?.limit ?? null;
    const rating = (p?.quality ?? h?.rating ?? null)?.toUpperCase() ?? null;
    const green = rating === 'GREEN';
    const delivered = h && h.sent >= 100 ? h.delivered / h.sent : null, read = h && h.sent >= 100 ? h.read / h.sent : null;
    const mine = rules.filter((r) => r.kind === 'waba' && r.target === n);
    const fixed = mine.find((r) => r.action === 'batches')?.value;
    const sentToday = h?.lastUsed === st.targetDate;
    const sentYesterday = !sentToday && !!h?.lastUsed && h.lastUsed >= yesterday;
    // Planned for the next day on another plan: no rest either way, so it rests like a number that sent yesterday.
    const next = sentToday ? undefined : plannedNext.get(n);
    const vs1Red = p?.bm === 'VS1' && rating === 'RED';
    const slowCap = p?.bm ? GREEN_ONLY_BMS[p.bm] : undefined;
    const batches = Math.min(fixed ?? (green ? 4 : 3), vs1Red ? VS1_RED_BATCHES : Number.MAX_SAFE_INTEGER, slowCap ?? Number.MAX_SAFE_INTEGER, limitBatches(limit, st.batchSize));
    const base = { number: n, bm: p?.bm ?? null, limit, platform: p?.platform ?? null, rating, ratingSource: p?.quality ? (p.qualitySource ?? null) : h?.rating ? 'history' as const : null,
      lastUsed: h?.lastUsed ?? null, daysUsed14: h?.daysUsed ?? 0, delivered, read, suggested: 0, batches: 0, use: false, spare: false, note: null };
    const never = mine.find((r) => r.action === 'never');
    const out = (reason: string) => ({ ...base, reason, group: 9, rank: 0 });
    if (never) return out(`Your rule: never use${never.note ? ` (${never.note})` : ''}`);
    if (p?.excludedReason) return out(p.excludedReason);
    // A second webinar the same day (15 Oct 2026): the morning's numbers do not go again.
    if (sentToday) return out(`Sent today already (${h!.batchesToday} ${h!.batchesToday === 1 ? 'batch' : 'batches'}): a number sends once a day`);
    // the owner (6 Oct 2026): a YELLOW number rests until it is GREEN again; RED ones are used after a day's rest.
    // the owner (29 Oct 2026): fewer people rather than the same number two days running.
    if (next) return out(`Planned for ${shortDate(next)}: rests today; the run is cut instead`);
    if (sentYesterday) return out(`${h!.planned ? `Planned for ${shortDate(h!.lastUsed)}` : `Sent yesterday (${shortDate(h!.lastUsed)})`}: rests today; the run is cut instead`);
    if (slowCap !== undefined && !green) return out(`${base.bm}: GREEN numbers only for now (back from a ban), this one is ${rating ?? 'not rated'}`);
    if (rating === 'YELLOW') return out(`YELLOW${base.ratingSource === 'meta' ? ' (Meta, live)' : ''}: resting until it is GREEN again`);
    if (delivered !== null && delivered < MIN_DELIVERED) return out(`Delivered only ${Math.round(delivered * 100)}% on ${h!.planned ? 'its last send' : shortDate(h!.lastUsed)}`);
    // When Meta's live answer and the sheet disagree, both are shown (8 Oct 2026: three numbers RED on the sheet were GREEN at Meta).
    const sheetSays = base.ratingSource === 'meta' && p?.sheetQuality && p.sheetQuality.toUpperCase() !== rating ? `; sheet says ${p.sheetQuality.toUpperCase()}` : '';
    const why = [
      h ? `${h.planned ? 'Planned for' : 'Rested since'} ${shortDate(h.lastUsed)}` : 'Fresh: not used in the last two weeks',
      rating ? `${rating}${base.ratingSource === 'meta' ? ` (Meta, live${sheetSays})` : base.ratingSource === 'sheet' ? ' (sheet)' : ''}` : 'no rating',
      p?.bm ? `${p.bm} ${limit ?? ''}`.trim() : limit, delivered !== null ? `${Math.round(delivered * 100)}% delivered` : null,
      fixed !== undefined ? `your rule: ${fixed} batches` : null, slowCap !== undefined ? `${base.bm}: GREEN only, ${slowCap} batches at most` : null, vs1Red ? `VS1 RED: ${VS1_RED_BATCHES} batches a day` : null,
    ].filter(Boolean).join(' · ');
    // the owner's rotation (6 Oct 2026): after fresh GREEN, the numbers that sent two days ago come back first.
    const group = !h ? (green ? 0 : 4) : h.lastUsed === twoDays ? 1 : green ? 2 : 3;
    const rank = group === 1 ? (green ? 0 : 1) : h ? Date.parse(h.lastUsed) : -limitRank(limit);
    return { ...base, suggested: batches, batches, reason: why, group, rank };
  }).sort((a, b) => a.group - b.group || a.rank - b.rank || a.number.localeCompare(b.number));
  let left = needed, spares = 0;
  // A BM's day already holds what the morning sent (15 Oct 2026: BM29 and NS1 had used their 7 batches by 11 AM).
  const bmLeft = new Map<string, number>();
  for (const r of rows) if (r.bm && hist.get(r.number)?.lastUsed === st.targetDate) bmLeft.set(r.bm, (bmLeft.get(r.bm) ?? capOfRow(r)) - (hist.get(r.number)?.batchesToday ?? 0));
  const capOf = (r: WabaRow) => capOfRow(r);
  function capOfRow(r: WabaRow) { const c = r.bm ? bmDailyCap(r.limit) : null; return c === null ? Number.MAX_SAFE_INTEGER : Math.floor(c / st.batchSize); }
  const out: WabaRow[] = [];
  let greens = 0, vs1 = 0;
  for (const { group, rank: _rank, ...r } of rows) {
    if (group !== 9 && r.batches > 0) {
      const room = r.bm ? (bmLeft.get(r.bm) ?? capOf(r)) : Number.MAX_SAFE_INTEGER;
      if (room <= 0) r.reason = `${r.bm} is at 75% of its ${r.limit} limit today · ${r.reason}`;
      else if (r.rating === 'GREEN' && greens >= MAX_GREEN_NUMBERS) r.reason = `Kept back: ${MAX_GREEN_NUMBERS} GREEN numbers a day at most · ${r.reason}`;
      else if (r.bm === 'VS1' && vs1 >= MAX_VS1_NUMBERS) r.reason = `Kept back: ${MAX_VS1_NUMBERS} VS1 numbers a day at most · ${r.reason}`;
      else if (left > 0) {
        r.batches = r.suggested = Math.min(r.batches, left, room); r.use = true; left -= r.batches;
        if (r.bm) bmLeft.set(r.bm, room - r.batches);
        if (r.rating === 'GREEN') greens++;
        if (r.bm === 'VS1') vs1++;
      } else if (spares < SPARES) { r.spare = true; spares++; r.reason = `Spare · ${r.reason}`; }
      else r.reason = `Not needed today · ${r.reason}`;
    }
    out.push(r);
  }
  return out;
}
