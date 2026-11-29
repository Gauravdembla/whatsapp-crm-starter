/**
 * Backfills history that lives in the Google Sheets the campaigns were run from.
 *
 *   tsx scripts/import-sheets.ts history     --sheet <id> [--dry-run] [--tab 16-08-2026]
 *   tsx scripts/import-sheets.ts suppress    --sheet <id> --tab 'Unsubscribers' [--dry-run]
 *   tsx scripts/import-sheets.ts payments    --sheet <id> --tab Sheet1 [--dry-run]
 *   tsx scripts/import-sheets.ts tabs        --sheet <id>
 *   tsx scripts/import-sheets.ts headers     --sheet <id> --tab Sheet1
 *
 * Reading is server-side through the configured service account, so a 50MB spreadsheet costs
 * nothing here. Every write is idempotent: re-running a sheet changes nothing the second time.
 */
import { sql } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { getGoogleSheetsClient } from '../src/lib/google-sheets.js';
import { toE164, toEmail } from '@aoe/normaliser';
import { newId } from '../src/lib/ids.js';
import { pgArray } from '../src/lib/sql.js';

const argv = process.argv.slice(2);
const mode = argv[0];
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};
const dryRun = argv.includes('--dry-run');
const CHUNK = 2000;

/** A tab named 16-08-2026 is the day that campaign went out; 27-08-2026-Mor is one send of that day. */
const DATE_TAB = /^(\d{2})-(\d{2})-(\d{4})(?:-([A-Za-z]+))?$/;
const tabDate = (name: string): Date | null => {
  const m = DATE_TAB.exec(name.trim());
  if (!m) return null;
  const [, d, mo, y, part] = m;
  // Two sends on one day are hours apart, which keeps their usage rows distinct.
  const hour = part && /^eve/i.test(part) ? 12 : 4; // ~17:30 and ~09:30 IST
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, 0, 0));
  return Number.isNaN(date.getTime()) ? null : date;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, '');
/** Finds a column by what its header says, so a sheet that renames things still imports. */
const columnOf = (header: string[], ...wants: RegExp[]): number =>
  header.findIndex((h) => wants.some((w) => w.test(norm(h))));

interface Sheet { rows: string[][]; header: string[]; body: string[][] }

/** The header is the first row that names a phone column; anything above it is a title or a note. */
function split(rows: string[][]): Sheet | null {
  const idx = rows.findIndex((r) => r.some((c) => /mobile|phone|number|whatsapp/.test(norm(c))));
  if (idx === -1) return null;
  return { rows, header: rows[idx]!, body: rows.slice(idx + 1) };
}

/**
 * The payments sheet mixes day-first and month-first stamps across the years (15/04/2022 next to
 * 04/16/2025). Whichever number exceeds 12 settles it; when neither does, the sheet's own recent
 * style — month first — is assumed. Times are read as IST. The untouched string is kept in `raw`.
 */
function parseWhen(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(t);
  if (!m) {
    const loose = new Date(t);
    return Number.isNaN(loose.getTime()) ? null : loose.toISOString();
  }
  const [, a, b, y, hh, mi, ss, ap] = m;
  const first = Number(a), second = Number(b);
  const [mon, day] = first > 12 ? [second, first] : [first, second];
  let hour = hh ? Number(hh) : 0;
  if (ap) {
    const pm = /p/i.test(ap);
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  // IST is UTC+5:30; Date.UTC normalises the negative offsets.
  const d = new Date(Date.UTC(Number(y), mon - 1, day, hour - 5, (mi ? Number(mi) : 0) - 30, ss ? Number(ss) : 0));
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

const chunks = <T>(items: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

async function main() {
  const app = await buildApp({ startBoss: false });
  const sheets = await getGoogleSheetsClient(app);
  const spreadsheetId = flag('sheet');
  if (!spreadsheetId) throw new Error('--sheet <spreadsheetId> is required');
  const info = await sheets.getSpreadsheet(spreadsheetId);
  const only = flag('tab');

  if (mode === 'tabs') {
    const dated = info.sheets.filter((t) => DATE_TAB.test(t.trim()));
    console.log(JSON.stringify({ title: info.title, tabs: info.sheets.length, datedTabs: dated.length, dated, other: info.sheets.filter((t) => !DATE_TAB.test(t.trim())) }, null, 1));
    await app.close();
    return;
  }

  if (mode === 'headers') {
    if (!only) throw new Error('--tab <name> is required');
    const rows = await sheets.readTab(spreadsheetId, only);
    const sheet = split(rows);
    console.log(JSON.stringify({
      tab: only, rows: rows.length,
      header: (sheet?.header ?? rows[0] ?? []).map((h, i) => `${i}: ${h}`),
      firstRow: sheet?.body[0] ?? [],
    }, null, 1));
    await app.close();
    return;
  }

  if (mode === 'grep') {
    const needle = flag('q');
    if (!needle || !only) throw new Error('--tab <name> and --q <text> are required');
    const rows = await sheets.readTab(spreadsheetId, only);
    const hits = rows.map((r, i) => ({ line: i + 1, row: r })).filter(({ row }) => row.some((c) => c.includes(needle)));
    console.log(JSON.stringify({ tab: only, matches: hits.length, hits: hits.slice(0, 10) }, null, 1));
    await app.close();
    return;
  }

  if (mode === 'history') {
    const tabs = (only ? [only] : info.sheets).filter((t) => DATE_TAB.test(t.trim()));
    console.log(`${info.title}: ${tabs.length} dated tab(s)${dryRun ? ' (dry run)' : ''}`);
    const totals = { rows: 0, phones: 0, matched: 0, written: 0, unknown: 0 };
    for (const tab of tabs) {
      const when = tabDate(tab)!;
      const sheet = split(await sheets.readTab(spreadsheetId, tab));
      if (!sheet) { console.log(`  ${tab}: no phone column, skipped`); continue; }
      const phoneCol = columnOf(sheet.header, /mobile/, /phone/, /number/, /whatsapp/);
      const labelCol = columnOf(sheet.header, /campaignbatchid/, /batchid/);
      // Rows can carry their own batch id; those that do not are labelled with the tab's date.
      const byLabel = new Map<string, Set<string>>();
      let seen = 0;
      for (const row of sheet.body) {
        totals.rows++;
        const e164 = toE164(String(row[phoneCol] ?? ''));
        if (!e164) continue;
        const label = (labelCol === -1 ? '' : String(row[labelCol] ?? '').trim()) || tab;
        const set = byLabel.get(label) ?? new Set<string>();
        set.add(e164);
        byLabel.set(label, set);
        seen++;
      }
      totals.phones += seen;
      let matched = 0, written = 0;
      const groups = [...byLabel.entries()].flatMap(([label, set]) => chunks([...set]).map((part) => ({ label, part })));
      for (const { label, part } of groups) {
        const found = await app.db.execute(sql`
          select id, phone_e164 from contacts
          where (phone_e164 = any(${pgArray(part, 'text')}) or whatsapp_e164 = any(${pgArray(part, 'text')})) and deleted_at is null`);
        const ids = (found.rows as unknown as { id: string }[]).map((r) => r.id);
        matched += ids.length;
        if (!ids.length || dryRun) continue;
        const r = await app.db.execute(sql`
          insert into contact_campaign_usage (contact_id, kind, batch_label, used_at)
          select id, 'whatsapp_export', ${label}, ${when} from unnest(${pgArray(ids, 'uuid')}) as t(id)
          on conflict do nothing returning id`);
        written += r.rows.length;
      }
      totals.matched += matched; totals.written += written; totals.unknown += seen - matched;
      console.log(`  ${tab}: ${seen} numbers, ${matched} known, ${written} new usage row(s)`);
    }
    if (!dryRun && totals.written) {
      console.log('recomputing per-contact export counts…');
      await app.db.execute(sql`
        update contacts c set wa_export_count = u.n, last_wa_export_at = u.last_at, wa_batch_label = u.label
        from (
          select contact_id, count(*)::int as n, max(used_at) as last_at,
                 (array_agg(batch_label order by used_at desc))[1] as label
          from contact_campaign_usage where kind = 'whatsapp_export' group by contact_id
        ) u
        where c.id = u.contact_id and (c.wa_export_count <> u.n or c.last_wa_export_at is distinct from u.last_at)`);
    }
    console.log(JSON.stringify(totals));
    await app.close();
    return;
  }

  if (mode === 'suppress') {
    if (!only) throw new Error('--tab <name> is required');
    const sheet = split(await sheets.readTab(spreadsheetId, only));
    if (!sheet) throw new Error(`no phone column found in ${only}`);
    const phoneCol = columnOf(sheet.header, /mobile/, /phone/, /number/, /whatsapp/);
    const phones = [...new Set(sheet.body.map((r) => toE164(String(r[phoneCol] ?? ''))).filter((p): p is string => !!p))];
    console.log(`${only}: ${sheet.body.length} rows, ${phones.length} valid numbers${dryRun ? ' (dry run)' : ''}`);
    let added = 0, marked = 0;
    for (const part of chunks(phones)) {
      if (dryRun) continue;
      const ins = await app.db.execute(sql`
        insert into suppressions (id, phone_e164, phone_national, contact_id, reason, source, created_by_actor)
        select gen_random_uuid(), p, regexp_replace(p, '^\\+91', ''),
               (select id from contacts where phone_e164 = p and deleted_at is null limit 1),
               'Unsubscribed (imported from the batch sheet)', 'import', 'system'
        from unnest(${pgArray(part, 'text')}) as t(p)
        on conflict (phone_e164) where phone_e164 is not null do nothing
        returning id`);
      added += ins.rows.length;
      const upd = await app.db.execute(sql`
        update contacts set suppressed_at = coalesce(suppressed_at, now())
        where phone_e164 = any(${pgArray(part, 'text')}) and suppressed_at is null and deleted_at is null returning id`);
      marked += upd.rows.length;
    }
    console.log(JSON.stringify({ phones: phones.length, suppressionsAdded: added, contactsMarked: marked }));
    await app.close();
    return;
  }

  if (mode === 'payments') {
    // Named explicitly: this workbook has other tabs that are not payments to import.
    if (!only) throw new Error("--tab <name> is required for payments, e.g. --tab Sheet1");
    const tabs = [only];
    let rows = 0, imported = 0, skipped = 0;
    for (const tab of tabs) {
      const sheet = split(await sheets.readTab(spreadsheetId, tab));
      if (!sheet) { console.log(`  ${tab}: no phone column, skipped`); continue; }
      const col = {
        phone: columnOf(sheet.header, /mobile/, /phone/, /number/),
        email: columnOf(sheet.header, /email/),
        name: columnOf(sheet.header, /^name$/, /fullname/),
        amount: columnOf(sheet.header, /amount/, /price/),
        product: columnOf(sheet.header, /programtitle/, /product/, /item/),
        // The sheet spells it "Paymnet Status"; match on the word that is right.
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
      if (col.phone === -1 && col.email === -1) { console.log(`  ${tab}: no phone or email, skipped`); continue; }
      // An id is only an id if it appears once. "SD-Gpay-Gpay" and "Gpay" are notes several rows
      // share, and using one as a key silently folds unrelated payments into a single row.
      const idCounts = new Map<string, number>();
      for (const row of sheet.body) {
        const cell = col.externalId === -1 ? '' : String(row[col.externalId] ?? '').trim();
        if (cell) idCounts.set(cell, (idCounts.get(cell) ?? 0) + 1);
      }

      for (const row of sheet.body) {
        rows++;
        const phone = col.phone === -1 ? null : toE164(String(row[col.phone] ?? ''));
        const email = col.email === -1 ? null : toEmail(String(row[col.email] ?? ''));
        if (!phone && !email) { skipped++; continue; }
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
        if (dryRun) { imported++; continue; }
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
        if (res.rows.length) imported++; else skipped++;
      }
      console.log(`  ${tab}: ${sheet.body.length} rows`);
    }
    console.log(JSON.stringify({ rows, imported, skipped }));
    await app.close();
    return;
  }

  throw new Error(`unknown mode ${mode ?? '(none)'} — use tabs | history | suppress | payments`);
}

await main();
