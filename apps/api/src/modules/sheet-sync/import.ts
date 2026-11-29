import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { toE164, toEmail } from '@aoe/normaliser';
import { getGoogleSheetsClient } from '../../lib/google-sheets.js';
import { newId } from '../../lib/ids.js';
import { pgArray } from '../../lib/sql.js';

const CHUNK = 2000;

export interface SyncProgress { (done: number, total: number, note?: string): Promise<void> | void }
export interface HistoryResult { tabs: number; rows: number; phones: number; matched: number; written: number; unknown: number; tabNames?: string[] }
export interface SuppressResult { phones: number; suppressionsAdded: number; contactsMarked: number }
export interface PaymentsResult { rows: number; imported: number; skipped: number }

/**
 * A tab named after the day a campaign went out: 16-08-2026 or 16/08/2026, optionally with the webinar's
 * time (02-10-2026 11:00, 02/10/2026 - 07 PM, 02-10-2026 7:30pm) or the older word suffix (27-08-2026-Eve).
 */
const DATE_PART = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\s*-?\s*(.+))?$/;
const TIME_PART = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?\s*m?\.?$/i;
const IST_OFFSET_MIN = 330;

/** When a dated tab's campaign went out. With a time: that time in India. Without: ~09:30 IST, or ~17:30 for "-Eve". */
export function tabDate(name: string): Date | null {
  const m = DATE_PART.exec(name.trim());
  if (!m) return null;
  const [, d, mo, y, rest] = m;
  const day = Number(d), month = Number(mo), year = Number(y);
  let hour = 9, minute = 30;
  if (rest) {
    const t = TIME_PART.exec(rest.trim());
    if (t) {
      hour = Number(t[1]); minute = t[2] ? Number(t[2]) : 0;
      const half = t[3]?.toLowerCase();
      if (half && (hour < 1 || hour > 12)) return null;
      if (half === 'p' && hour < 12) hour += 12;
      if (half === 'a' && hour === 12) hour = 0;
      if (hour > 23 || minute > 59) return null;
    } else if (/^[a-z]+$/i.test(rest.trim())) {
      // Two sends on one day are hours apart, which keeps their usage rows distinct.
      if (/^eve/i.test(rest.trim())) { hour = 17; minute = 30; }
    } else return null;
  }
  const utc = Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MIN * 60_000;
  const check = new Date(utc + IST_OFFSET_MIN * 60_000);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1 || check.getUTCFullYear() !== year) return null;
  return new Date(utc);
}
export const isDateTab = (name: string): boolean => tabDate(name) !== null;

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, '');
/** Finds a column by what its header says, so a sheet that renames things still imports. */
export const columnOf = (header: string[], ...wants: RegExp[]): number =>
  header.findIndex((h) => wants.some((w) => w.test(norm(h))));

interface Sheet { rows: string[][]; header: string[]; body: string[][] }

/** The header is the first row that names a phone column; anything above it is a title or a note. */
export function split(rows: string[][]): Sheet | null {
  const idx = rows.findIndex((r) => r.some((c) => /mobile|phone|number|whatsapp/.test(norm(c))));
  if (idx === -1) return null;
  return { rows, header: rows[idx]!, body: rows.slice(idx + 1) };
}

/**
 * The payments sheet mixes day-first and month-first stamps across the years (15/04/2022 next to
 * 04/16/2025). Whichever number exceeds 12 settles it; when neither does, the sheet's own recent
 * style — month first — is assumed. Times are read as IST. The untouched string is kept in `raw`.
 */
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "Oct", "October" → 10; "Octember" → 0. */
const monthNumber = (name: string) => MONTH_NAMES.findIndex((m) => name.length >= 3 && m.startsWith(name.toLowerCase())) + 1;

/**
 * A sheet time is India time, whichever way the payments sheet has written it over the years:
 * "13-October-2026 23:15:16", "October 13 2026 23:15:16", "2026-10-13 23:15:16", "13/10/2026 16:42", "08/19/24 10:59AM".
 * (14 Oct 2026: a bare wall time left to the runtime was read as UTC, 5½ hours late.)
 */
export function parseWhen(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const time = String.raw`(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$`;
  const named = new RegExp(String.raw`^(\d{1,2})[ /-]([A-Za-z]{3,})[ /,-]+(\d{4})` + time).exec(t);
  const monthFirst = named ? null : new RegExp(String.raw`^([A-Za-z]{3,})[ /-]+(\d{1,2})[ ,/-]+(\d{4})` + time).exec(t);
  const iso = named || monthFirst ? null : new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})` + time).exec(t);
  const numeric = named || monthFirst || iso ? null : new RegExp(String.raw`^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})` + time).exec(t);
  if (!named && !monthFirst && !iso && !numeric) {
    // Anything else (a string carrying its own zone, say) is left to the runtime.
    const loose = new Date(t);
    return Number.isNaN(loose.getTime()) ? null : loose.toISOString();
  }
  let year: number, mon: number, day: number, rest: (string | undefined)[];
  if (named || monthFirst) {
    const [, a, b, y, ...r] = (named ?? monthFirst)!;
    mon = monthNumber(named ? b! : a!);
    if (!mon) return null;
    day = Number(named ? a : b); year = Number(y); rest = r;
  } else if (iso) {
    const [, y, mo, d, ...r] = iso;
    year = Number(y); mon = Number(mo); day = Number(d); rest = r;
  } else {
    const [, a, b, y, ...r] = numeric!;
    const first = Number(a), second = Number(b);
    // Month first when ambiguous ("12/01/2025" is 1 Dec); a two-digit year is this century.
    [mon, day] = first > 12 ? [second, first] : [first, second];
    year = y!.length === 2 ? 2000 + Number(y) : Number(y); rest = r;
  }
  const [hh, mi, ss, ap] = rest;
  let hour = hh ? Number(hh) : 0;
  if (ap) {
    const pm = /p/i.test(ap);
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  // IST is UTC+5:30; Date.UTC normalises the negative offsets.
  const d = new Date(Date.UTC(year, mon - 1, day, hour - 5, (mi ? Number(mi) : 0) - 30, ss ? Number(ss) : 0));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Every status the sheet uses means the money arrived; only these words mean it did not. */
function paymentStatus(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (/refund/.test(v)) return 'refunded';
  if (/fail|declin|cancel/.test(v)) return 'failed';
  if (/pending|initiat|await/.test(v)) return 'pending';
  if (/authoris|authoriz/.test(v)) return 'authorised';
  return 'captured';
}

/** The gateway as the CRM names it; the sheet's own wording is kept in metadata either way. */
function paymentProvider(raw: string): string {
  const v = raw.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (v.includes('razorpay')) return 'razorpay';
  if (v.includes('tagmango')) return 'tagmango';
  if (v.includes('instamojo')) return 'instamojo';
  if (v.includes('gpay') || v.includes('googlepay')) return 'gpay';
  if (v.includes('paytm')) return 'paytm';
  if (v.includes('rigi')) return 'rigi';
  if (v.includes('bank')) return 'bank_transfer';
  if (v.includes('cash') || v.includes('manual')) return 'manual';
  return 'other';
}

export const chunks = <T>(items: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};


/** The chosen dated tabs' send history, or every dated tab when none are named. A named tab the sheet no longer has is skipped. */
export async function importHistory(app: FastifyInstance, spreadsheetId: string, only: string | string[] | undefined, onProgress?: SyncProgress): Promise<HistoryResult> {
  const sheets = await getGoogleSheetsClient(app);
  const info = await sheets.getSpreadsheet(spreadsheetId);
  const wanted = only === undefined ? null : new Set((Array.isArray(only) ? only : [only]).map((t) => t.trim()));
  const tabs = info.sheets.filter((t) => isDateTab(t) && (!wanted || wanted.has(t.trim())));
  const totals: HistoryResult = { tabs: tabs.length, rows: 0, phones: 0, matched: 0, written: 0, unknown: 0, tabNames: tabs.map((t) => t.trim()) };
  let done = 0;
  for (const name of tabs) {
    const when = tabDate(name)!;
    const sheet = split(await sheets.readTab(spreadsheetId, name));
    done++;
    await onProgress?.(done, tabs.length, name);
    if (!sheet) continue;
    const phoneCol = columnOf(sheet.header, /mobile/, /phone/, /number/, /whatsapp/);
    const labelCol = columnOf(sheet.header, /campaignbatchid/, /batchid/);
    const byLabel = new Map<string, Set<string>>();
    let seen = 0;
    for (const row of sheet.body) {
      totals.rows++;
      const e164 = toE164(String(row[phoneCol] ?? ''));
      if (!e164) continue;
      const label = (labelCol === -1 ? '' : String(row[labelCol] ?? '').trim()) || name;
      const set = byLabel.get(label) ?? new Set<string>();
      set.add(e164);
      byLabel.set(label, set);
      seen++;
    }
    totals.phones += seen;
    let matched = 0;
    for (const [label, set] of byLabel) {
      for (const part of chunks([...set])) {
        const found = await app.db.execute(sql`
          select id from contacts
          where (phone_e164 = any(${pgArray(part, 'text')}) or whatsapp_e164 = any(${pgArray(part, 'text')})) and deleted_at is null`);
        const ids = (found.rows as unknown as { id: string }[]).map((r) => r.id);
        matched += ids.length;
        if (!ids.length) continue;
        const r = await app.db.execute(sql`
          insert into contact_campaign_usage (contact_id, kind, batch_label, used_at)
          select id, 'whatsapp_export', ${label}, ${when} from unnest(${pgArray(ids, 'uuid')}) as t(id)
          on conflict do nothing returning id`);
        totals.written += r.rows.length;
      }
    }
    totals.matched += matched;
    totals.unknown += seen - matched;
  }
  if (totals.written) {
    await app.db.execute(sql`
      update contacts c set wa_export_count = u.n, last_wa_export_at = u.last_at, wa_batch_label = u.label
      from (
        select contact_id, count(*)::int as n, max(used_at) as last_at,
               (array_agg(batch_label order by used_at desc))[1] as label
        from contact_campaign_usage where kind = 'whatsapp_export' group by contact_id
      ) u
      where c.id = u.contact_id and (c.wa_export_count <> u.n or c.last_wa_export_at is distinct from u.last_at)`);
  }
  return totals;
}

/** An unsubscribers tab: every valid number becomes a suppression and marks its contact. */
export async function importSuppressions(app: FastifyInstance, spreadsheetId: string, tab: string, onProgress?: SyncProgress): Promise<SuppressResult> {
  const sheets = await getGoogleSheetsClient(app);
  const sheet = split(await sheets.readTab(spreadsheetId, tab));
  if (!sheet) throw new Error(`no phone column found in ${tab}`);
  const phoneCol = columnOf(sheet.header, /mobile/, /phone/, /number/, /whatsapp/);
  const phones = [...new Set(sheet.body.map((r) => toE164(String(r[phoneCol] ?? ''))).filter((p): p is string => !!p))];
  const out: SuppressResult = { phones: phones.length, suppressionsAdded: 0, contactsMarked: 0 };
  let done = 0;
  for (const part of chunks(phones)) {
    const ins = await app.db.execute(sql`
      insert into suppressions (id, phone_e164, phone_national, contact_id, reason, source, created_by_actor)
      select gen_random_uuid(), p, regexp_replace(p, '^\\+91', ''),
             (select id from contacts where phone_e164 = p and deleted_at is null limit 1),
             'Unsubscribed (imported from the batch sheet)', 'import', 'system'
      from unnest(${pgArray(part, 'text')}) as t(p)
      on conflict (phone_e164) where phone_e164 is not null do nothing
      returning id`);
    out.suppressionsAdded += ins.rows.length;
    const upd = await app.db.execute(sql`
      update contacts set suppressed_at = coalesce(suppressed_at, now())
      where phone_e164 = any(${pgArray(part, 'text')}) and suppressed_at is null and deleted_at is null returning id`);
    out.contactsMarked += upd.rows.length;
    done += part.length;
    await onProgress?.(done, phones.length, tab);
  }
  return out;
}

/** One payments tab. Named explicitly: the workbook holds tabs that are not payments to import. */
export async function importPayments(app: FastifyInstance, spreadsheetId: string, tab: string, onProgress?: SyncProgress): Promise<PaymentsResult> {
  const sheets = await getGoogleSheetsClient(app);
  const sheet = split(await sheets.readTab(spreadsheetId, tab));
  if (!sheet) throw new Error(`no phone or email column found in ${tab}`);
  const col = {
    phone: columnOf(sheet.header, /mobile/, /phone/, /number/),
    email: columnOf(sheet.header, /email/),
    name: columnOf(sheet.header, /^name$/, /fullname/),
    amount: columnOf(sheet.header, /amount/, /price/),
    product: columnOf(sheet.header, /programtitle/, /product/, /item/),
    status: columnOf(sheet.header, /status/),
    source: columnOf(sheet.header, /paymentsource/, /source$/),
    externalId: columnOf(sheet.header, /paymentid/, /transactionid/),
    type: columnOf(sheet.header, /paymenttype/),
    primaryLeadSource: columnOf(sheet.header, /primaryleadsource/),
    leadSource: columnOf(sheet.header, /^leadsource$/),
    clid: columnOf(sheet.header, /clientid/, /clickid/),
    remarks: columnOf(sheet.header, /remark/, /note/),
    at: columnOf(sheet.header, /timestamp/, /date/),
  };
  if (col.phone === -1 && col.email === -1) throw new Error(`no phone or email column in ${tab}`);
  const result: PaymentsResult = { rows: 0, imported: 0, skipped: 0 };
  const idCounts = new Map<string, number>();
  for (const row of sheet.body) {
    const cell = col.externalId === -1 ? '' : String(row[col.externalId] ?? '').trim();
    if (cell) idCounts.set(cell, (idCounts.get(cell) ?? 0) + 1);
  }
  for (const row of sheet.body) {
    result.rows++;
    const phone = col.phone === -1 ? null : toE164(String(row[col.phone] ?? ''));
    const email = col.email === -1 ? null : toEmail(String(row[col.email] ?? ''));
    if (!phone && !email) { result.skipped++; continue; }
        // "70000(50+20)" and "INR 38111.64" both mean the number at the front, not every digit present.
        const amount = /\d+(?:\.\d+)?/.exec(String(row[col.amount] ?? ''))?.[0] ?? '0';
        const rawAt = String(row[col.at] ?? '').trim();
        const paidAt = parseWhen(rawAt);
        const at = (i: number) => (i === -1 ? '' : String(row[i] ?? '').trim());
        const status = paymentStatus(at(col.status));
        const sourceText = at(col.source);
        const provider = paymentProvider(sourceText);
        // The gateway's own id is the real key — but the column also holds notes like "Gpay" or
        // "bank transfer", which are not ids and would fold unrelated payments into one another.
        // Whatever the cell says is kept as the payment's reference. It is only unusable as the
        // dedupe key when it is a note rather than an id ("Gpay", "bank transfer"), because two
        // unrelated payments would then share it; those get a generated key and keep the note.
        const idCell = at(col.externalId);
        const unique = idCell !== '' && idCounts.get(idCell) === 1;
        const externalId = unique ? idCell : `sheet:${tab}:${phone ?? email}:${amount}:${rawAt}`;
        const metadata = {
          paymentReference: idCell || null, paymentSource: sourceText || null,
          paymentType: at(col.type) || null, clientId: at(col.clid) || null, sheetStatus: at(col.status) || null,
        };
        const res = await app.db.execute(sql`
          with found as (
            select id, lifecycle from contacts
            where deleted_at is null and (${phone}::text is not null and phone_e164 = ${phone} or ${email}::text is not null and email = ${email})
            order by (phone_e164 = ${phone}) desc limit 1
          ), made as (
            insert into contacts (id, lifecycle, name, email, phone_e164, phone_national, phone_country, lead_source, primary_lead_source)
            select ${newId()}, 'customer', ${at(col.name) || null}, ${email}, ${phone},
                   regexp_replace(coalesce(${phone}, ''), '^\\+91', ''), 'IN', ${at(col.leadSource) || null}, ${at(col.primaryLeadSource) || null}
            where not exists (select 1 from found) and ${phone}::text is not null
            returning id
          ), target as (select id from found union all select id from made),
          fill as (
            -- A contact matched on phone keeps its own identity, but takes what it was missing.
            update contacts set
              email = case when email is null and ${email}::text is not null
                            and not exists (select 1 from contacts o where o.email = ${email} and o.deleted_at is null)
                       then ${email} else email end,
              lead_source = coalesce(lead_source, ${at(col.leadSource) || null}),
              primary_lead_source = coalesce(primary_lead_source, ${at(col.primaryLeadSource) || null}),
              updated_at = now()
            where id in (select id from target)
          ), promo as (
            update contacts set lifecycle = 'customer', updated_at = now()
            where id in (select id from target) and lifecycle <> 'customer' and ${status} = 'captured' returning id
          )
          insert into payments (id, contact_id, external_id, provider, amount, currency, status, product, description, paid_at, metadata, raw)
          select ${newId()}, id, ${externalId}, ${provider}, ${amount}::numeric, 'INR', ${status},
                 ${at(col.product) || null}, ${at(col.remarks) || null},
                 coalesce(${paidAt}::timestamptz, now()), ${JSON.stringify(metadata)}::jsonb,
                 ${JSON.stringify({ tab, row, timestamp: rawAt })}::jsonb
          from target
          on conflict (provider, external_id) where external_id is not null do update set
            amount = excluded.amount, status = excluded.status, product = excluded.product,
            description = excluded.description, metadata = excluded.metadata, updated_at = now()
          returning contact_id`);
    if (res.rows.length) result.imported++; else result.skipped++;
    if (result.rows % 500 === 0) await onProgress?.(result.rows, sheet.body.length, tab);
  }
  await onProgress?.(sheet.body.length, sheet.body.length, tab);
  return result;
}
