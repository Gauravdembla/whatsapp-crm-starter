import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { normalisePhone, type NormalisedPhone } from '@aoe/normaliser';
import { getGoogleSheetsClient } from '../../lib/google-sheets.js';
import { newId } from '../../lib/ids.js';
import { pgArray } from '../../lib/sql.js';
import { emitBulkEvent } from '../contacts/events.js';
import { isDateTab, chunks, columnOf, importHistory, split, type HistoryResult } from './import.js';

export interface MissingContactsResult {
  tab: string; dryRun: boolean; rows: number; invalid: number; phones: number;
  alreadyInCrm: number; toCreate: number; created: number; suppressed: number;
  usage: HistoryResult | null;
}
interface Candidate { phone: NormalisedPhone; raw: string; name: string | null }

/** Every distinct valid number in the tab, first name seen wins. Values are kept exactly as the sheet has them. */
function candidates(rows: string[][]): { rows: number; invalid: number; list: Candidate[] } {
  const sheet = split(rows);
  if (!sheet) return { rows: 0, invalid: 0, list: [] };
  const phoneCol = columnOf(sheet.header, /mobile/, /phone/, /number/, /whatsapp/);
  const nameCol = columnOf(sheet.header, /^name$/, /fullname/, /name/);
  const byPhone = new Map<string, Candidate>();
  let invalid = 0;
  for (const row of sheet.body) {
    const raw = String(row[phoneCol] ?? '');
    const r = normalisePhone(raw);
    if (!r.ok) { if (raw.trim()) invalid++; continue; }
    const name = nameCol === -1 ? '' : String(row[nameCol] ?? '').trim();
    if (!byPhone.has(r.value!.e164)) byPhone.set(r.value!.e164, { phone: r.value!, raw, name: name || null });
  }
  return { rows: sheet.body.length, invalid, list: [...byPhone.values()] };
}

async function existingPhones(app: FastifyInstance, phones: string[]): Promise<Set<string>> {
  const r = await app.db.execute(sql`
    select phone_e164 as p from contacts where phone_e164 = any(${pgArray(phones, 'text')}) and deleted_at is null
    union select whatsapp_e164 from contacts where whatsapp_e164 = any(${pgArray(phones, 'text')}) and deleted_at is null`);
  return new Set((r.rows as { p: string }[]).map((x) => x.p));
}

/** New leads for one chunk; a number on the suppression list arrives already suppressed. */
async function insertChunk(app: FastifyInstance, part: Candidate[], leadSource: string, tab: string): Promise<{ ids: string[]; suppressed: number }> {
  const json = JSON.stringify(part.map((c) => ({
    id: newId(), name: c.name, e164: c.phone.e164, national: c.phone.national, country: c.phone.country, mobile: c.phone.isMobile, raw: c.raw,
  })));
  return app.db.transaction(async (tx) => {
    const r = await tx.execute(sql`
      insert into contacts (id, lifecycle, name, phone_e164, phone_national, phone_country, phone_is_mobile, phone_raw, lead_source, attributes, suppressed_at)
      select (x->>'id')::uuid, 'lead', x->>'name', x->>'e164', x->>'national', x->>'country', (x->>'mobile')::boolean, x->>'raw', ${leadSource}::text,
             jsonb_build_object('sheetTab', ${tab}::text),
             (select min(s.created_at) from suppressions s where s.phone_e164 = x->>'e164')
      from jsonb_array_elements(${json}::jsonb) x
      on conflict do nothing returning id, suppressed_at is not null as suppressed`);
    const rows = r.rows as { id: string; suppressed: boolean }[];
    const ids = rows.map((x) => x.id);
    await emitBulkEvent(app, tx, 'contact.created', ids, { source: 'sheet', leadSource, tab }, null);
    return { ids, suppressed: rows.filter((x) => x.suppressed).length };
  });
}

/**
 * Brings the people in one sheet tab who are not in the CRM yet into it as leads, with the sheet's
 * name as their lead source, then records the tab's send history for everyone in it. Existing
 * contacts are never changed. `dryRun` only counts.
 */
export async function addMissingContacts(app: FastifyInstance, src: { spreadsheetId: string; label: string }, tab: string, dryRun: boolean,
  onProgress?: (done: number, total: number) => Promise<void>): Promise<MissingContactsResult> {
  const sheets = await getGoogleSheetsClient(app);
  const { rows, invalid, list } = candidates(await sheets.readTab(src.spreadsheetId, tab));
  const out: MissingContactsResult = { tab, dryRun, rows, invalid, phones: list.length, alreadyInCrm: 0, toCreate: 0, created: 0, suppressed: 0, usage: null };
  const parts = chunks(list);
  let done = 0;
  for (const part of parts) {
    const known = await existingPhones(app, part.map((c) => c.phone.e164));
    const fresh = part.filter((c) => !known.has(c.phone.e164));
    out.alreadyInCrm += part.length - fresh.length;
    out.toCreate += fresh.length;
    if (!dryRun && fresh.length) {
      const r = await insertChunk(app, fresh, src.label, tab);
      out.created += r.ids.length;
      out.suppressed += r.suppressed;
    }
    await onProgress?.(++done, parts.length);
  }
  if (!dryRun && isDateTab(tab)) out.usage = await importHistory(app, src.spreadsheetId, tab);
  return out;
}
