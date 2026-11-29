import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { toE164 } from '@aoe/normaliser';
import { getGoogleSheetsClient } from '../../lib/google-sheets.js';
import { getFetch } from '../../lib/http.js';
import { newId } from '../../lib/ids.js';
import { loadYesSettings, saveYesSettings, type YesSettings } from './settings.js';

/** The buttons that mean "register me" (the owner's templates use three wordings). */
export const YES_BUTTONS = ["Yes, I'll attend", 'Yes, I Will Attend!', "Yes, I'll be there"] as const;
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "04-October-2026 10:30:00" or "04/10/2026 10:30" in India time. */
export function parseTransition(raw: string): Date | null {
  const v = raw.trim();
  const named = /^(\d{1,2})-([a-z]+)-(\d{4})\s+(\d{1,2}):(\d{2})/i.exec(v);
  const numeric = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s+(\d{1,2}):(\d{2})/.exec(v);
  const m = named ?? numeric;
  if (!m) return null;
  const month = named ? MONTHS.findIndex((x) => x.startsWith(named[2]!.toLowerCase().slice(0, 3))) : Number(m[2]) - 1;
  if (month < 0) return null;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5])) - IST_MS);
}

/**
 * The webinar a WhatsApp press belongs to (the owner, 4 Oct 2026): the tag in Current Webinar's WhatsApp row,
 * which moves on 45 minutes after the webinar starts. WhatsApp registration closes 40 minutes after the
 * start, so nobody is sent after that.
 */
export const TAG_MOVES_AFTER_MS = 45 * 60_000;
export const SEND_CLOSES_AFTER_MS = 40 * 60_000;
export interface Window { tag: string; from: Date; to: Date; sendUntil: Date }

/** "5-Oct-26 11:00" (Current Webinar's "Webinar Date and Time") in India time. */
export function parseWebinarStart(raw: string): Date | null {
  const m = /^(\d{1,2})-([a-z]{3})[a-z]*-(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})/i.exec(raw.trim());
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.startsWith(m[2]!.toLowerCase()));
  if (month < 0) return null;
  const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return new Date(Date.UTC(year, month, Number(m[1]), Number(m[4]), Number(m[5])) - IST_MS);
}

/**
 * The window of presses for the current tag: from the previous tag's cutoff (remembered between checks;
 * a day before this one's at first) to 45 minutes after this webinar starts.
 */
export function windowFor(tag: string, start: Date, previous: { tag: string; from: string; to: string } | null | undefined): Window {
  const to = new Date(start.getTime() + TAG_MOVES_AFTER_MS);
  const from = previous?.tag === tag ? new Date(previous.from)
    : previous && new Date(previous.to) < to ? new Date(previous.to) : new Date(to.getTime() - DAY_MS);
  return { tag, from, to, sendUntil: new Date(start.getTime() + SEND_CLOSES_AFTER_MS) };
}

/** A row written a few minutes before the press (clock drift between WhatsApp and the sheet) still counts. */
const ROW_SLACK_MS = 10 * 60_000;

/** Master Leads Data's Timestamp: a sheet serial (India time) or text like 04-10-2026 00:28:08 / 01/04/2024 00:03:22. */
export function rowTime(raw: string): number | null {
  const v = raw.trim();
  if (/^\d{5}(\.\d+)?$/.test(v)) return Math.round((Number(v) - 25_569) * DAY_MS) - IST_MS;
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(v);
  return m ? Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)) - IST_MS : null;
}

/**
 * Which presses belong to which webinar: the current webinar takes presses until its transition time,
 * the next one from then until its own. A day before the current transition is the start.
 */

async function values(app: FastifyInstance, id: string, ranges: string[], render: 'FORMATTED_VALUE' | 'FORMULA'): Promise<string[][][]> {
  const token = await (await getGoogleSheetsClient(app)).getAccessToken();
  const q = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const res = await getFetch()(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchGet?${q}&valueRenderOption=${render}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Scheduler sheet read failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { valueRanges: { values?: unknown[][] }[] };
  return j.valueRanges.map((vr) => (vr.values ?? []).map((row) => row.map((c) => (c === null || c === undefined ? '' : String(c)))));
}

/** Every Master Leads Data row since `since`: the registrant's mobile and when the row was written. */
export async function readRegistrations(app: FastifyInstance, since: Date): Promise<{ phone: string; at: Date }[]> {
  const s = await loadYesSettings(app);
  const [stamps, mobiles] = await values(app, s.spreadsheetId, [`'${s.leadsTab}'!A2:A`, `'${s.leadsTab}'!F2:F`], 'FORMULA');
  const out: { phone: string; at: Date }[] = [];
  for (let i = 0; i < mobiles!.length; i++) {
    const at = rowTime(stamps![i]?.[0] ?? ''), phone = toE164(mobiles![i]?.[0] ?? '');
    if (at !== null && phone && at >= since.getTime()) out.push({ phone, at: new Date(at) });
  }
  return out;
}

/** The WhatsApp row of "Current Webinar" (column A says WhatsApp): its Webinar Tag and Webinar Date and Time. */
async function readCurrent(app: FastifyInstance, s: YesSettings): Promise<{ tag: string; start: Date }> {
  const [rows] = await values(app, s.spreadsheetId, [`'${s.currentTab}'!A1:Q20`], 'FORMATTED_VALUE');
  const header = rows![0] ?? [];
  const col = (re: RegExp) => header.findIndex((h) => re.test(h.trim()));
  const tagCol = col(/^webinar tag$/i), whenCol = col(/^webinar date and time$/i), transCol = col(/^transition time$/i);
  const row = rows!.slice(1).find((r) => /whats\s*app/i.test(r[0] ?? ''));
  if (!row) throw new Error(`"${s.currentTab}" has no row with WhatsApp in column A`);
  const tag = (row[tagCol] ?? '').trim();
  const transition = transCol === -1 ? null : parseTransition(row[transCol] ?? '');
  const start = (whenCol === -1 ? null : parseWebinarStart(row[whenCol] ?? '')) ?? (transition ? new Date(transition.getTime() + 30 * 60_000) : null);
  if (!tag || !start) throw new Error(`"${s.currentTab}" WhatsApp row needs a Webinar Tag and a Webinar Date and Time`);
  return { tag, start };
}

/** The upcoming webinar as the scheduler sheet has it (the Current Webinar tab's WhatsApp row). */
export async function readCurrentWebinar(app: FastifyInstance): Promise<{ tag: string; start: Date }> {
  return readCurrent(app, await loadYesSettings(app));
}

interface Press { from_phone: string; contact_id: string | null; connection_id: string | null; button: string; pressed_at: string }

export interface CheckResult { checkedAt: string; tags: { tag: string; from: string; to: string; sendUntil: string; pressed: number; inSheet: number; missing: number }[] }

/** One pass: presses per window, looked up by mobile in Master Leads Data under that tag, recorded per person. */
export async function runYesCheck(app: FastifyInstance): Promise<CheckResult> {
  const s = await loadYesSettings(app);
  const now = new Date();
  // Only the current WhatsApp tag: Future Webinar is not read (4 Oct 2026: it put 172 presses under 06 Oct).
  const current = await readCurrent(app, s);
  const window = windowFor(current.tag, current.start, s.window);
  await saveYesSettings(app, { window: { tag: window.tag, from: window.from.toISOString(), to: window.to.toISOString() } });
  const windows = [window];
  const [stamps, mobiles, tags] = await values(app, s.spreadsheetId, [`'${s.leadsTab}'!A2:A`, `'${s.leadsTab}'!F2:F`, `'${s.leadsTab}'!H2:H`], 'FORMULA');
  const inSheet = new Map<string, Set<string>>();
  // When each mobile's newest row was added: a press followed by a row counts as registered whatever tag
  // the automation chose (3 Oct: presses during that day's webinar were tagged for it, not the next one).
  const newestRow = new Map<string, number>();
  for (let i = 0; i < Math.max(mobiles!.length, tags!.length); i++) {
    const e = toE164(mobiles![i]?.[0] ?? ''), tag = (tags![i]?.[0] ?? '').trim();
    if (!e) continue;
    const at = rowTime(stamps![i]?.[0] ?? '');
    if (at !== null && at > (newestRow.get(e) ?? 0)) newestRow.set(e, at);
    if (!tag) continue;
    if (!inSheet.has(tag)) inSheet.set(tag, new Set());
    inSheet.get(tag)!.add(e);
  }
  const out: CheckResult = { checkedAt: now.toISOString(), tags: [] };
  for (const w of windows) {
    const presses = (await app.db.execute(sql`
      select distinct on (m.from_phone) m.from_phone, m.contact_id, m.connection_id, coalesce(m.text_body, m.payload->'button'->>'text') as button, m.received_at as pressed_at
      from inbound_messages m
      where m.received_at >= ${w.from} and m.received_at < ${w.to} and m.type in ('button', 'interactive')
        and coalesce(m.text_body, m.payload->'button'->>'text') = any(${sql.raw(`array[${YES_BUTTONS.map((b) => `'${b.replace(/'/g, "''")}'`).join(',')}]`)})
      order by m.from_phone, m.received_at`)).rows as unknown as Press[];
    const have = inSheet.get(w.tag) ?? new Set<string>();
    const registeredAfter = (p: Press) => (newestRow.get(p.from_phone) ?? 0) >= new Date(p.pressed_at).getTime() - ROW_SLACK_MS;
    const rows = presses.map((p) => ({ id: newId(), phone: p.from_phone, contactId: p.contact_id, connectionId: p.connection_id, button: p.button, pressedAt: p.pressed_at, found: have.has(p.from_phone) || registeredAfter(p) }));
    if (rows.length) await record(app, w.tag, rows, now);
    // A row under this tag whose press is outside its window was filed under the wrong webinar: kept, never counted or sent.
    await app.db.execute(sql`update webinar_yes_checks set status = 'misfiled' where webinar_tag = ${w.tag}
      and (pressed_at < ${w.from} or pressed_at >= ${w.to}) and status in ('missing', 'in_sheet') and sent_at is null`);
    out.tags.push({ tag: w.tag, from: w.from.toISOString(), to: w.to.toISOString(), sendUntil: w.sendUntil.toISOString(), pressed: rows.length, inSheet: rows.filter((r) => r.found).length, missing: rows.filter((r) => !r.found).length });
  }
  return out;
}

/** Sent or failed rows keep their send history; a later check only moves missing ↔ in_sheet. */
async function record(app: FastifyInstance, tag: string, rows: { id: string; phone: string; contactId: string | null; connectionId: string | null; button: string; pressedAt: string; found: boolean }[], now: Date) {
  await app.db.execute(sql`
    insert into webinar_yes_checks (id, webinar_tag, phone_e164, contact_id, connection_id, button, pressed_at, status, first_missing_at, checked_at)
    select (r->>'id')::uuid, ${tag}, r->>'phone', (r->>'contactId')::uuid, (r->>'connectionId')::uuid, r->>'button', (r->>'pressedAt')::timestamptz,
           case when (r->>'found')::boolean then 'in_sheet' else 'missing' end, case when (r->>'found')::boolean then null else ${now}::timestamptz end, ${now}
    from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) r
    on conflict (webinar_tag, phone_e164) do update set
      contact_id = coalesce(excluded.contact_id, webinar_yes_checks.contact_id), connection_id = coalesce(webinar_yes_checks.connection_id, excluded.connection_id), checked_at = excluded.checked_at,
      status = case when webinar_yes_checks.status in ('sent', 'failed') and excluded.status = 'missing' then webinar_yes_checks.status else excluded.status end,
      first_missing_at = coalesce(webinar_yes_checks.first_missing_at, excluded.first_missing_at)`);
}
