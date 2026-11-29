import { sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbTx } from '@aoe/db';
import { actorOf } from '../lib/audit.js';
import { newId } from '../lib/ids.js';
import { pgArray } from '../lib/sql.js';
import type { AuthContext } from '../plugins/auth.js';
import { emitBulkEvent } from '../modules/contacts/events.js';
import { contactColumn } from '../modules/custom-fields/registry.js';
import type { CsvRecord } from '../modules/imports/csv.js';
import { hasSpecialChars, normaliseImportRow, type ImportRow, type MappingPlan } from '../modules/imports/mapping.js';
import { SHEET_ROW_HEADER, type ImportOptions, type StagedOutcome } from '../modules/imports/schemas.js';
import { toRecord } from '../modules/imports/csv.js';
import { ensureTags } from '../modules/tags/service.js';

export interface ImportContext {
  app: FastifyInstance; importId: string; actor: AuthContext | null; options: ImportOptions; plan: MappingPlan; headers: string[]; withActivities: boolean;
  /** `check` stages every row's outcome without touching contacts; `apply` (the default) writes them. */
  mode?: 'check' | 'apply';
  /** Shared across chunks by the check job, so a duplicate anywhere in the file is caught, not only within one chunk. */
  seen?: { phones: Set<string>; emails: Set<string> };
  activityTitle?: string;
}
export interface ChunkStats { inserted: number; updated: number; skipped: number; errored: number }
/** Everything the check counted, by outcome, plus how many phones were normalised on the way in. */
export type CheckCounts = Partial<Record<StagedOutcome | 'read' | 'phoneNormalised' | 'mobilePrefixed' | 'replacesOlder' | 'customerNumberAdded', number>>;

/** `replaces` is an older lead holding this row's email that the Data Cleaner will delete; `note` is shown on the review. */
export interface Pending { line: number; raw: Record<string, string>; row: ImportRow; id: string; suppressed: boolean; replaces?: string; note?: string }
/** `contact` is the normalised row when the row was set aside after parsing (suppressed, customer, conflict), so the review can still show who it was. */
export interface RowError { row: number; code: string; message: string; raw: Record<string, string>; contact?: ImportRow }
interface Existing { id: string; phone_e164: string | null; email: string | null; lifecycle: string }

const normKey = (s: string) => s.trim().toLowerCase();

/** Parses, de-duplicates and classifies the chunk; nothing here touches the database. */
export function classify(ctx: ImportContext, records: CsvRecord[]): { pending: Pending[]; errors: RowError[] } {
  const errors: RowError[] = [];
  const pending: Pending[] = [];
  const seenPhone = ctx.seen?.phones ?? new Set<string>(), seenEmail = ctx.seen?.emails ?? new Set<string>();
  for (const rec of records) {
    const raw = toRecord(ctx.headers, rec.values);
    const r = normaliseImportRow(rec.values, ctx.plan, ctx.options);
    if (!r.ok) { errors.push({ row: rec.line, code: r.code, message: r.message, raw }); continue; }
    if (ctx.options.skipNameSpecialChars && hasSpecialChars(r.row.name)) { errors.push({ row: rec.line, code: 'name_special_chars', message: `Name "${r.row.name}" has characters other than letters, spaces and periods`, raw }); continue; }
    // The Data Cleaner judges people by their mobile alone: two rows with one email are two people.
    const dupe = (r.row.phoneE164 && seenPhone.has(r.row.phoneE164)) || (!ctx.options.cleanerRules && r.row.email && seenEmail.has(r.row.email));
    if (dupe) { errors.push({ row: rec.line, code: 'duplicate_in_file', message: 'Same phone or email appears earlier in the file', raw, contact: r.row }); continue; }
    // the owner's order: the duplicate check sees the number before validity is judged.
    if (r.row.phoneInvalid) {
      if (r.row.phoneE164) seenPhone.add(r.row.phoneE164);
      errors.push({ row: rec.line, code: 'mobile_invalid', message: `Mobile "${r.row.phoneRaw}" is not 91 followed by 6, 7, 8 or 9`, raw, contact: r.row });
      continue;
    }
    if (r.row.phoneE164) seenPhone.add(r.row.phoneE164);
    if (r.row.email) seenEmail.add(r.row.email);
    pending.push({ line: rec.line, raw, row: r.row, id: newId(), suppressed: false });
  }
  return { pending, errors };
}

export async function markSuppressed(tx: DbTx, ctx: ImportContext, pending: Pending[], errors: RowError[]): Promise<Pending[]> {
  const phones = pending.map(p => p.row.phoneE164).filter((x): x is string => !!x);
  const emails = pending.map(p => p.row.email).filter((x): x is string => !!x);
  if (!phones.length && !emails.length) return pending;
  const r = await tx.execute(sql`select phone_e164, email from suppressions where phone_e164 = any(${pgArray(phones, 'text')}) or email = any(${pgArray(emails, 'text')})`);
  const sp = new Set<string>(), se = new Set<string>();
  for (const s of r.rows as { phone_e164: string | null; email: string | null }[]) { if (s.phone_e164) sp.add(s.phone_e164); if (s.email) se.add(s.email); }
  const keep: Pending[] = [];
  for (const p of pending) {
    p.suppressed = (!!p.row.phoneE164 && sp.has(p.row.phoneE164)) || (!ctx.options.cleanerRules && !!p.row.email && se.has(p.row.email));
    if (p.suppressed && ctx.options.skipSuppressed) errors.push({ row: p.line, code: 'suppressed', message: 'Phone or email is on the suppression list', raw: p.raw , contact: p.row });
    else keep.push(p);
  }
  return keep;
}

/** Splits pending rows into inserts / updates by `matchBy`, flagging identity clashes the unique indexes would otherwise reject. */
export async function partition(tx: DbTx, ctx: ImportContext, pending: Pending[], errors: RowError[]): Promise<{ inserts: Pending[]; updates: Pending[]; skipped: number; existing: Pending[] }> {
  const phones = pending.map(p => p.row.phoneE164).filter((x): x is string => !!x);
  const emails = pending.map(p => p.row.email).filter((x): x is string => !!x);
  const r = await tx.execute(sql`select id, phone_e164, email, lifecycle from contacts where deleted_at is null and (phone_e164 = any(${pgArray(phones, 'text')}) or email = any(${pgArray(emails, 'text')}))`);
  const byPhone = new Map<string, Existing>(), byEmail = new Map<string, Existing>();
  for (const e of r.rows as unknown as Existing[]) { if (e.phone_e164) byPhone.set(e.phone_e164, e); if (e.email) byEmail.set(e.email, e); }
  const inserts: Pending[] = [], updates: Pending[] = [], existing: Pending[] = [];
  let skipped = 0;
  const { matchBy, onConflict, skipCustomers } = ctx.options;
  for (const p of pending) {
    const onPhone = p.row.phoneE164 ? byPhone.get(p.row.phoneE164) : undefined;
    const onEmail = p.row.email ? byEmail.get(p.row.email) : undefined;
    if (ctx.options.cleanerRules && !onPhone) {
      // Mobile-only: a new number is a new lead. The pasted row is the fresh data (the owner, 2 Oct 2026): an email that
      // belongs to an older lead moves to the new number and that lead is deleted. A customer is never deleted: the
      // new number becomes their WhatsApp number instead.
      if (onEmail && onEmail.lifecycle === 'customer') {
        p.id = onEmail.id;
        // Only the number is added: the customer's own name, lead source, tags and fields win.
        Object.assign(p.row, { whatsappE164: p.row.phoneE164, whatsappRaw: p.row.phoneRaw, phoneE164: null, phoneNational: null, phoneCountry: null, phoneIsMobile: null, phoneRaw: null, email: null, emailRaw: null, name: null, tags: [], columns: {}, attributes: {} });
        p.note = 'Email belongs to a customer; the new number is added as their WhatsApp number';
        updates.push(p);
        continue;
      }
      if (onEmail) { p.replaces = onEmail.id; p.note = 'Fresh data: takes the email over from an older lead, which is deleted'; }
      inserts.push(p);
      continue;
    }
    const mPhone = matchBy.includes('phone') ? onPhone : undefined, mEmail = matchBy.includes('email') ? onEmail : undefined;
    if (mPhone && mEmail && mPhone.id !== mEmail.id) { errors.push({ row: p.line, code: 'conflict', message: 'Phone and email belong to two different contacts', raw: p.raw , contact: p.row }); continue; }
    const match = mPhone ?? mEmail;
    const other = onPhone && onPhone.id !== match?.id ? 'phone' : !ctx.options.cleanerRules && onEmail && onEmail.id !== match?.id ? 'email' : null;
    if (other) { errors.push({ row: p.line, code: 'conflict', message: `The ${other} already belongs to another contact`, raw: p.raw }); continue; }
    if (!match) { inserts.push(p); continue; }
    p.id = match.id;
    // A customer's values win: the row is set aside whatever the conflict rule says.
    if (skipCustomers && match.lifecycle === 'customer') { errors.push({ row: p.line, code: 'customer', message: 'Already a customer; not changed', raw: p.raw , contact: p.row }); continue; }
    if (onConflict === 'update') updates.push(p);
    else if (onConflict === 'skip') { skipped++; existing.push(p); }
    else errors.push({ row: p.line, code: 'exists', message: 'A contact with this phone or email already exists', raw: p.raw , contact: p.row });
  }
  return { inserts, updates, skipped, existing };
}

const rowJson = (p: Pending) => ({ id: p.id, ...p.row, suppressed: p.suppressed });
const promotedColumns = (plan: MappingPlan): string[] =>
  [...new Set([...plan.fields, ...plan.constants.fields].filter(f => f.def.storage === 'column' && f.def.columnName && contactColumn(f.def.columnName)).map(f => f.def.columnName!))];

export async function insertRows(tx: DbTx, ctx: ImportContext, rows: Pending[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const a = actorOf(ctx.actor);
  const cols = promotedColumns(ctx.plan);
  const colNames = cols.length ? sql.raw(cols.map(c => `, "${c}"`).join('')) : sql``;
  const colValues = cols.length ? sql.raw(cols.map(c => `, r->'columns'->>'${c}'`).join('')) : sql``;
  const r = await tx.execute(sql`insert into contacts (id, lifecycle, name, email, email_raw, phone_e164, phone_national, phone_country, phone_is_mobile, phone_raw, whatsapp_e164, whatsapp_raw, attributes, suppressed_at, created_by_actor, created_by_id${colNames})
    select (r->>'id')::uuid, (r->>'lifecycle')::contact_lifecycle, r->>'name', r->>'email', r->>'emailRaw', r->>'phoneE164', r->>'phoneNational', r->>'phoneCountry', (r->>'phoneIsMobile')::boolean, r->>'phoneRaw',
      r->>'whatsappE164', r->>'whatsappRaw', jsonb_strip_nulls(coalesce(r->'attributes', '{}'::jsonb)), case when (r->>'suppressed')::boolean then now() end, ${a.actorType}, ${a.actorId}${colValues}
    from jsonb_array_elements(${JSON.stringify(rows.map(rowJson))}::jsonb) r on conflict do nothing returning id`);
  return new Set((r.rows as { id: string }[]).map(x => x.id));
}

/** Identity columns only fill gaps; mapped fields overwrite; lifecycle changes only when the CSV carried one. */
export async function updateRows(tx: DbTx, ctx: ImportContext, rows: Pending[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const cols = promotedColumns(ctx.plan);
  const colSets: SQL = cols.length ? sql.raw(cols.map(c => `, "${c}" = case when r->'columns' ? '${c}' then r->'columns'->>'${c}' else c."${c}" end`).join('')) : sql``;
  const r = await tx.execute(sql`update contacts c set
      name = coalesce(r->>'name', c.name),
      lifecycle = case when (r->>'lifecycleFromCsv')::boolean then (r->>'lifecycle')::contact_lifecycle else c.lifecycle end,
      email = coalesce(c.email, r->>'email'), email_raw = case when c.email is null then r->>'emailRaw' else c.email_raw end,
      phone_e164 = coalesce(c.phone_e164, r->>'phoneE164'), phone_national = coalesce(c.phone_national, r->>'phoneNational'), phone_country = coalesce(c.phone_country, r->>'phoneCountry'),
      phone_is_mobile = coalesce(c.phone_is_mobile, (r->>'phoneIsMobile')::boolean), phone_raw = coalesce(c.phone_raw, r->>'phoneRaw'),
      whatsapp_e164 = coalesce(r->>'whatsappE164', c.whatsapp_e164), whatsapp_raw = coalesce(r->>'whatsappRaw', c.whatsapp_raw),
      attributes = jsonb_strip_nulls(c.attributes || coalesce(r->'attributes', '{}'::jsonb))${colSets}
    from jsonb_array_elements(${JSON.stringify(rows.map(rowJson))}::jsonb) r where c.id = (r->>'id')::uuid returning c.id`);
  return new Set((r.rows as { id: string }[]).map(x => x.id));
}

export async function applyTags(tx: DbTx, ctx: ImportContext, rows: Pending[]) {
  const tagged = rows.filter(p => p.row.tags.length);
  if (!tagged.length) return;
  const refs = await ensureTags(tx, [...new Set(tagged.flatMap(p => p.row.tags))]);
  const idByName = new Map(refs.map(t => [normKey(t.name), t.id]));
  const a = actorOf(ctx.actor);
  const payload = tagged.map(p => ({ id: p.id, tagIds: [...new Set(p.row.tags.map(n => idByName.get(normKey(n))).filter((x): x is string => !!x))] }));
  await tx.execute(sql`insert into contact_tags (contact_id, tag_id, applied_by_actor, applied_by_id)
    select (r->>'id')::uuid, t.value::uuid, ${a.actorType}, ${a.actorId} from jsonb_array_elements(${JSON.stringify(payload)}::jsonb) r cross join lateral jsonb_array_elements_text(r->'tagIds') t
    on conflict do nothing`);
}

export async function writeSideRows(tx: DbTx, ctx: ImportContext, done: { id: string; action: 'inserted' | 'updated' }[], errors: RowError[]) {
  const a = actorOf(ctx.actor);
  if (errors.length) await tx.execute(sql`insert into import_row_errors (import_job_id, row_number, raw, error_code, message)
    select ${ctx.importId}, (e->>'row')::int, e->'raw', e->>'code', e->>'message' from jsonb_array_elements(${JSON.stringify(errors)}::jsonb) e on conflict do nothing`);
  if (ctx.withActivities && done.length) await tx.execute(sql`insert into activities (contact_id, type, title, data, actor_type, actor_id)
    select (r->>'id')::uuid, 'imported', ${ctx.activityTitle ?? 'Imported from CSV'}, jsonb_build_object('importId', ${ctx.importId}::text, 'action', r->>'action'), ${a.actorType}, ${a.actorId}
    from jsonb_array_elements(${JSON.stringify(done)}::jsonb) r`);
  await emitBulkEvent(ctx.app, tx, 'contact.created', done.filter(d => d.action === 'inserted').map(d => d.id), { importId: ctx.importId }, ctx.actor);
  await emitBulkEvent(ctx.app, tx, 'contact.updated', done.filter(d => d.action === 'updated').map(d => d.id), { importId: ctx.importId }, ctx.actor);
}

/** Google row number of a snapshot row, when the CSV carries one. */
const sheetRowOf = (raw: Record<string, string>): number | null => {
  const n = Number(raw[SHEET_ROW_HEADER]);
  return Number.isInteger(n) && n > 0 ? n : null;
};

interface Staged { line: number; raw: Record<string, string>; outcome: StagedOutcome; reason: string | null; row: ImportRow | null; contactId: string | null }

async function stageRows(tx: DbTx, ctx: ImportContext, rows: Staged[]): Promise<void> {
  if (!rows.length) return;
  const payload = rows.map(r => ({
    line: r.line, sheetRow: sheetRowOf(r.raw), raw: r.raw, row: r.row, name: r.row?.name ?? null, phone: r.row?.phoneE164 ?? null, email: r.row?.email ?? null,
    outcome: r.outcome, reason: r.reason, contactId: r.contactId,
  }));
  await tx.execute(sql`insert into import_staged_rows (import_job_id, row_number, sheet_row, raw, row, name, phone_e164, email, outcome, reason, contact_id)
    select ${ctx.importId}, (r->>'line')::int, (r->>'sheetRow')::int, r->'raw', r->'row', r->>'name', r->>'phone', r->>'email', r->>'outcome', r->>'reason', (r->>'contactId')::uuid
    from jsonb_array_elements(${JSON.stringify(payload)}::jsonb) r on conflict (import_job_id, row_number) do update set
      outcome = excluded.outcome, reason = excluded.reason, row = excluded.row, name = excluded.name, phone_e164 = excluded.phone_e164, email = excluded.email, contact_id = excluded.contact_id`);
}

const asOutcome = (code: string): StagedOutcome => (code === 'duplicate_in_file' ? 'duplicate_in_sheet' : code === 'exists' ? 'existing' : code as StagedOutcome);

/**
 * The check: the same classify → suppression → partition as apply, but every row is written to
 * import_staged_rows with its outcome and nothing touches contacts. Counts come back per outcome.
 */
export async function checkImportChunk(ctx: ImportContext, records: CsvRecord[]): Promise<CheckCounts> {
  const { pending, errors } = classify(ctx, records);
  return ctx.app.db.transaction(async (tx) => {
    const live = await markSuppressed(tx, ctx, pending, errors);
    const { inserts, updates, existing } = await partition(tx, ctx, live, errors);
    const staged: Staged[] = [
      ...errors.map(e => ({ line: e.row, raw: e.raw, outcome: asOutcome(e.code), reason: e.message, row: e.contact ?? null, contactId: null })),
      ...inserts.map(p => ({ line: p.line, raw: p.raw, outcome: 'insert' as const, reason: p.note ?? (p.suppressed ? 'On the suppression list; imported but never messaged' : null), row: p.row, contactId: p.replaces ?? null })),
      ...updates.map(p => ({ line: p.line, raw: p.raw, outcome: 'update' as const, reason: p.note ?? 'Already in the CRM; blanks will be filled in', row: p.row, contactId: p.id })),
      ...existing.map(p => ({ line: p.line, raw: p.raw, outcome: 'existing' as const, reason: 'Already in the CRM; left as is', row: p.row, contactId: p.id })),
    ];
    await stageRows(tx, ctx, staged);
    const counts: CheckCounts = { read: records.length, phoneNormalised: pending.filter(p => p.row.phoneRaw && p.row.phoneRaw !== p.row.phoneE164).length };
    const prefixed = pending.filter(p => p.row.phonePrefixed).length;
    if (prefixed) counts.mobilePrefixed = prefixed;
    const replaces = inserts.filter(p => p.replaces).length;
    if (replaces) counts.replacesOlder = replaces;
    const toCustomer = updates.filter(p => p.note).length;
    if (toCustomer) counts.customerNumberAdded = toCustomer;
    for (const r of staged) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    return counts;
  });
}

/**
 * The older leads a Data Cleaner paste replaces are deleted (soft, so their numbers' unsubscribes and
 * history stay) before the fresh rows go in, which frees their emails. A customer is never deleted; if one
 * became a customer since the check, the fresh row goes in without that email instead.
 */
async function deleteReplaced(tx: DbTx, ctx: ImportContext, rows: Pending[]): Promise<void> {
  const replacing = rows.filter(p => p.replaces);
  if (!replacing.length) return;
  const r = await tx.execute(sql`update contacts set deleted_at = now() where id = any(${pgArray(replacing.map(p => p.replaces!), 'uuid')}) and deleted_at is null and lifecycle <> 'customer' returning id`);
  const deleted = new Set((r.rows as { id: string }[]).map(x => x.id));
  for (const p of replacing) if (!deleted.has(p.replaces!)) { p.row.email = null; p.row.emailRaw = null; }
  await emitBulkEvent(ctx.app, tx, 'contact.deleted', [...deleted], { importId: ctx.importId, reason: 'replaced_by_fresh_paste' }, ctx.actor);
}

/** Apply for a checked import: only the rows the check marked `insert`/`update` are written, from the staged copy. */
export async function applyStagedChunk(ctx: ImportContext, rows: { rowNumber: number; raw: Record<string, string>; row: ImportRow; outcome: StagedOutcome; contactId: string | null }[]): Promise<ChunkStats> {
  const inserts: Pending[] = [], updates: Pending[] = [];
  for (const r of rows) {
    // An insert's contactId is the older lead it replaces, never its own id.
    const p: Pending = { line: r.rowNumber, raw: r.raw, row: r.row, id: r.outcome === 'update' && r.contactId ? r.contactId : newId(), suppressed: false, ...(r.outcome === 'insert' && r.contactId ? { replaces: r.contactId } : {}) };
    if (r.outcome === 'update' && r.contactId) updates.push(p); else inserts.push(p);
  }
  return ctx.app.db.transaction(async (tx) => {
    // Suppressions can change between check and apply, so the flag is set again here.
    const live = await markSuppressed(tx, ctx, inserts, []);
    await deleteReplaced(tx, ctx, live);
    const insertedIds = await insertRows(tx, ctx, live);
    const updatedIds = await updateRows(tx, ctx, updates);
    const written = [...live.filter(p => insertedIds.has(p.id)), ...updates.filter(p => updatedIds.has(p.id))];
    await applyTags(tx, ctx, written);
    const done = written.map(p => ({ id: p.id, action: insertedIds.has(p.id) ? 'inserted' as const : 'updated' as const }));
    await writeSideRows(tx, ctx, done, []);
    const stats: ChunkStats = { inserted: insertedIds.size, updated: updatedIds.size, skipped: rows.length - insertedIds.size - updatedIds.size, errored: 0 };
    await tx.execute(sql`update import_jobs set inserted = inserted + ${stats.inserted}, updated = updated + ${stats.updated}, skipped = skipped + ${stats.skipped} where id = ${ctx.importId}`);
    return stats;
  });
}

/** One 2k-record chunk end to end, inside a single transaction: classify → suppression → partition → insert/update → tags → errors/activities/events. */
export async function applyImportChunk(ctx: ImportContext, records: CsvRecord[]): Promise<ChunkStats> {
  const { pending, errors } = classify(ctx, records);
  return ctx.app.db.transaction(async (tx) => {
    const live = await markSuppressed(tx, ctx, pending, errors);
    const { inserts, updates, skipped } = await partition(tx, ctx, live, errors);
    const insertedIds = await insertRows(tx, ctx, inserts);
    const updatedIds = await updateRows(tx, ctx, updates);
    const written = [...inserts.filter(p => insertedIds.has(p.id)), ...updates.filter(p => updatedIds.has(p.id))];
    await applyTags(tx, ctx, written);
    const done = written.map(p => ({ id: p.id, action: insertedIds.has(p.id) ? 'inserted' as const : 'updated' as const }));
    await writeSideRows(tx, ctx, done, errors);
    const stats: ChunkStats = { inserted: insertedIds.size, updated: updatedIds.size, skipped: skipped + (inserts.length - insertedIds.size) + (updates.length - updatedIds.size), errored: errors.length };
    await tx.execute(sql`update import_jobs set inserted = inserted + ${stats.inserted}, updated = updated + ${stats.updated}, skipped = skipped + ${stats.skipped}, errored = errored + ${stats.errored} where id = ${ctx.importId}`);
    return stats;
  });
}
