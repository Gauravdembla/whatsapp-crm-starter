import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { getGoogleSheetsClient } from '../../lib/google-sheets.js';
import { newId } from '../../lib/ids.js';
import { columnOf } from './import.js';

export const WABA_USING_TAB = 'WABA Using';
/** A rating read more than a day after the batch went out says nothing about the send, so it is not recorded. */
export const RATING_WINDOW_MS = 24 * 3_600_000;
const IST_OFFSET_MS = 330 * 60_000;

export interface SendersResult { batches: number; wabaNumbers: number; matchedSenders: number; ratingsCaptured: number; noRating: number; tooLateForRating: number; dates: string[]; skippedRows: number; skipped: string[] }

/**
 * A WABA number in any country's format: 91… for India, 1555… (US), 27… (South Africa). It is a sender
 * id, not a lead's phone, so it is not checked against one country's rules: a bare 10-digit Indian
 * mobile gets 91, anything else keeps its digits. Null only when there are too few or too many digits.
 */
export function wabaNumber(cell: string): string | null {
  const digits = cell.replace(/\D/g, '');
  const full = digits.length === 10 && /^[6-9]/.test(digits) ? `91${digits}` : digits;
  return full.length >= 8 && full.length <= 15 ? `+${full}` : null;
}

/** A sheet date cell: a serial number (days since 1899-12-30, in the sheet's India time) or text like 02/10/2026 07:30:00. */
export function sheetDateTime(raw: string): Date | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{4,6}(\.\d+)?$/.test(v)) {
    const serial = Number(v);
    if (serial < 30_000) return null;
    return new Date(Math.round((serial - 25_569) * 86_400_000) - IST_OFFSET_MS);
  }
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?)?$/i.exec(v);
  if (!m) return null;
  let hour = m[4] ? Number(m[4]) : 9;
  const minute = m[5] ? Number(m[5]) : 30;
  const half = m[6]?.toLowerCase();
  if (half === 'p' && hour < 12) hour += 12;
  if (half === 'a' && hour === 12) hour = 0;
  return new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), hour, minute) - IST_OFFSET_MS);
}

/** The India date of a moment, YYYY-MM-DD. */
const istDay = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** A batch id like Batch-1-B1-B10-02-10-2026-AOEWEB carries its day; used when the time cell is empty. */
function dateFromBatchId(batch: string): Date | null {
  const m = /(\d{2})-(\d{2})-(\d{4})/.exec(batch);
  return m ? new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 9, 30) - IST_OFFSET_MS) : null;
}

interface Health { status: string | null; limit: string | null }

/** "WABA Using": number → WABA Status and Limit. Its header is not on row 1 (row 1 holds totals), so it is looked for. */
function healthByNumber(rows: string[][]): Map<string, Health> {
  const out = new Map<string, Health>();
  const at = rows.slice(0, 6).findIndex((r) => columnOf(r, /^(waba)?number$/) !== -1 && columnOf(r, /wabastatus/) !== -1);
  if (at === -1) return out;
  const numberCol = columnOf(rows[at]!, /^(waba)?number$/);
  const statusCol = columnOf(rows[at]!, /wabastatus/);
  const limitCol = columnOf(rows[at]!, /^limit$/);
  for (const r of rows.slice(at + 1)) {
    const e164 = wabaNumber(String(r[numberCol] ?? ''));
    const status = String(r[statusCol] ?? '').trim() || null;
    const limit = limitCol === -1 ? null : String(r[limitCol] ?? '').trim() || null;
    if (e164 && (status || limit) && !out.has(e164)) out.set(e164, { status, limit });
  }
  return out;
}

interface Connection { id: string; digits: string; quality_rating: string | null }

/**
 * Reads the day's campaigns from "Setup WA.Team Campaigns" (batch id, WABA number, template, wa.team
 * campaign id, time, status) and each number's WABA Status from "WABA Using", then records one row per
 * batch. A rating, once captured, is kept on later syncs unless the batch moved to another number.
 */
export async function importSenders(app: FastifyInstance, sourceId: string, spreadsheetId: string, setupTab: string): Promise<SendersResult> {
  const sheets = await getGoogleSheetsClient(app);
  const setup = await sheets.readTab(spreadsheetId, setupTab);
  const using = await sheets.readTab(spreadsheetId, WABA_USING_TAB).catch(() => [] as string[][]);
  const header = setup[0] ?? [];
  const col = {
    batch: columnOf(header, /^campaignbatchid$/), waba: columnOf(header, /^wabanumber$/), template: columnOf(header, /^templatename$/),
    ext: columnOf(header, /^campaignid$/), when: columnOf(header, /^campaigndateandtime$/), status: columnOf(header, /^campaignstatus$/), name: columnOf(header, /^campaignname$/),
  };
  if (col.batch === -1 || col.waba === -1) throw new Error(`"${setupTab}" needs a "Campaign Batch ID" and a "WABA Number" column`);
  const health = healthByNumber(using);
  const conns = (await app.db.execute(sql`
    select id, regexp_replace(coalesce(display_phone, ''), '\\D', '', 'g') as digits, quality_rating from whatsapp_connections where deleted_at is null and display_phone is not null`)).rows as unknown as Connection[];
  const byDigits = new Map(conns.map((c) => [c.digits, c]));
  const cell = (r: string[], i: number) => (i === -1 ? '' : String(r[i] ?? '').trim());
  const now = new Date();
  const rows = [];
  const skipped: string[] = [];
  for (const [i, r] of setup.slice(1).entries()) {
    const batch = cell(r, col.batch);
    const rawWaba = cell(r, col.waba);
    if (!batch && !rawWaba) continue;
    const waba = wabaNumber(rawWaba);
    // A half-filled row is reported, never dropped silently (the owner's rule: every error is visible).
    if (!batch || !waba) { skipped.push(`row ${i + 2}: ${!batch ? 'no Campaign Batch ID' : `WABA Number "${rawWaba}" is not a phone number`}`); continue; }
    const at = sheetDateTime(cell(r, col.when)) ?? dateFromBatchId(batch);
    const ext = cell(r, col.ext) || null;
    const conn = byDigits.get(waba.replace(/\D/g, '')) ?? null;
    const late = at !== null && now.getTime() - at.getTime() > RATING_WINDOW_MS;
    rows.push({
      id: newId(), campaignKey: ext ? `wateam:${ext}` : `${batch}|${at?.toISOString() ?? ''}`, batchId: batch, campaignName: cell(r, col.name) || null,
      campaignAt: at?.toISOString() ?? null, campaignDate: istDay(at ?? now), wabaNumber: waba, connectionId: conn?.id ?? null,
      templateName: cell(r, col.template) || null, externalCampaignId: ext, campaignStatus: cell(r, col.status) || null,
      qualityRating: late ? null : health.get(waba)?.status ?? null, messagingLimit: late ? null : health.get(waba)?.limit ?? null,
      crmQualityRating: late ? null : conn?.quality_rating ?? null, sheetRow: i + 2, late,
    });
  }
  if (rows.length) await upsert(app, sourceId, rows, now);
  return {
    batches: rows.length, wabaNumbers: new Set(rows.map((r) => r.wabaNumber)).size, matchedSenders: rows.filter((r) => r.connectionId).length,
    ratingsCaptured: rows.filter((r) => r.qualityRating).length, noRating: rows.filter((r) => !r.qualityRating && !r.late).length,
    tooLateForRating: rows.filter((r) => r.late).length,
    dates: [...new Set(rows.map((r) => r.campaignDate))].sort(),
    skippedRows: skipped.length, skipped: skipped.slice(0, 20),
  };
}

async function upsert(app: FastifyInstance, sourceId: string, rows: Record<string, unknown>[], now: Date) {
  await app.db.execute(sql`
    insert into campaign_sender_log (id, source_id, campaign_key, batch_id, campaign_name, campaign_at, campaign_date, waba_number, connection_id, template_name,
      external_campaign_id, campaign_status, quality_rating, messaging_limit, crm_quality_rating, quality_captured_at, sheet_row, first_synced_at, last_synced_at)
    select (r->>'id')::uuid, ${sourceId}, r->>'campaignKey', r->>'batchId', r->>'campaignName', (r->>'campaignAt')::timestamptz, (r->>'campaignDate')::date, r->>'wabaNumber',
      (r->>'connectionId')::uuid, r->>'templateName', r->>'externalCampaignId', r->>'campaignStatus', r->>'qualityRating', r->>'messagingLimit', r->>'crmQualityRating',
      case when r->>'qualityRating' is not null or r->>'messagingLimit' is not null or r->>'crmQualityRating' is not null then ${now}::timestamptz end, (r->>'sheetRow')::int, ${now}, ${now}
    from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) r
    on conflict (campaign_key) do update set
      batch_id = excluded.batch_id, campaign_name = coalesce(excluded.campaign_name, campaign_sender_log.campaign_name),
      campaign_at = coalesce(excluded.campaign_at, campaign_sender_log.campaign_at), campaign_date = excluded.campaign_date,
      connection_id = excluded.connection_id, template_name = excluded.template_name, external_campaign_id = excluded.external_campaign_id,
      campaign_status = coalesce(excluded.campaign_status, campaign_sender_log.campaign_status), sheet_row = excluded.sheet_row, last_synced_at = excluded.last_synced_at,
      -- The rating at the time of sending is the first one captured for this number; a moved batch starts again.
      quality_rating = case when campaign_sender_log.waba_number = excluded.waba_number and campaign_sender_log.quality_rating is not null then campaign_sender_log.quality_rating else excluded.quality_rating end,
      crm_quality_rating = case when campaign_sender_log.waba_number = excluded.waba_number and campaign_sender_log.crm_quality_rating is not null then campaign_sender_log.crm_quality_rating else excluded.crm_quality_rating end,
      messaging_limit = case when campaign_sender_log.waba_number = excluded.waba_number and campaign_sender_log.messaging_limit is not null then campaign_sender_log.messaging_limit else excluded.messaging_limit end,
      quality_captured_at = case when campaign_sender_log.waba_number = excluded.waba_number and campaign_sender_log.quality_captured_at is not null then campaign_sender_log.quality_captured_at else excluded.quality_captured_at end,
      waba_number = excluded.waba_number`);
}
