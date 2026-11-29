import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { MultipartFile } from '@fastify/multipart';
import { and, desc, eq, gt, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { importJobs, importStagedRows } from '@aoe/db';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { detectHeaderRow, snapshotTab, writeCsv } from '../data-import/sheet-read.js';
import type { CustomFieldType } from '@aoe/shared';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import { customFieldRegistry, type FieldResolver } from '../custom-fields/registry.js';
import { customFieldsService } from '../custom-fields/service.js';
import { countDataRows, readHead, readHeaderAndSample, sniffDelimiter, streamRecords, toRecord, type Delimiter } from './csv.js';
import { compileMapping, normaliseImportRow, suggestMapping } from './mapping.js';
import { CLEAN_OUTCOMES, SAMPLE_PASTE_ROWS, type ImportDto, type ImportOptions, type Mapping, type PutMappingInput, type StagedGroup, type StagedOutcome } from './schemas.js';

export type ImportRow = typeof importJobs.$inferSelect;
/** Up to this size the exact row count is awaited before answering; bigger files get a byte-based estimate refined in the background. */
const SYNC_COUNT_BYTES = 16 * 1024 * 1024;
const VALIDATE_ROWS = 1_000;

export const importFilePath = (app: FastifyInstance, id: string) => join(app.config.DATA_DIR, 'imports', `${id}.csv`);

export function importsService(app: FastifyInstance) {
  const db = app.db;
  const registry = customFieldRegistry(app);
  const cfs = customFieldsService(app);

  const toDto = (r: ImportRow, resolver: FieldResolver): ImportDto => ({
    id: r.id, status: r.status as ImportDto['status'], originalFilename: r.originalFilename, sizeBytes: r.sizeBytes, rowCountEstimate: r.rowCountEstimate,
    delimiter: r.delimiter, headers: r.headers, sampleRows: r.sampleRows, suggestedMapping: r.headers.length ? suggestMapping(r.headers, resolver) : null, mapping: r.mapping,
    options: r.options as ImportOptions | null, constants: r.constants, jobId: r.jobId, inserted: r.inserted, updated: r.updated, skipped: r.skipped, errored: r.errored, error: r.error,
    createdBy: r.createdBy, createdAt: r.createdAt, finishedAt: r.finishedAt,
    sourceKind: r.sourceKind as ImportDto['sourceKind'], sheetSourceId: r.sheetSourceId, sheetTab: r.sheetTab, headerRow: r.headerRow, fromRow: r.fromRow, toRow: r.toRow,
    autoApply: r.autoApply, checkedAt: r.checkedAt, checkCounts: r.checkCounts,
  });

  async function getRow(id: string): Promise<ImportRow> {
    const [r] = await db.select().from(importJobs).where(eq(importJobs.id, id)).limit(1);
    if (!r) throw notFound('Import');
    return r;
  }

  async function upload(file: MultipartFile, req: FastifyRequest): Promise<ImportDto> {
    const id = newId();
    const path = importFilePath(app, id);
    await mkdir(join(app.config.DATA_DIR, 'imports'), { recursive: true });
    await pipeline(file.file, createWriteStream(path));
    if (file.file.truncated) throw badRequest('CSV exceeds the 500 MB upload limit');
    const { size } = await stat(path);
    const { head } = await readHead(path);
    const delimiter = sniffDelimiter(head);
    const { headers, sampleRows } = await readHeaderAndSample(path, delimiter);
    if (!headers.length) throw badRequest('CSV has no header row');
    const rowCountEstimate = await estimateRows(id, path, size, head);
    const [row] = await db.insert(importJobs).values({
      id, filePath: path, originalFilename: file.filename || null, sizeBytes: size, rowCountEstimate, headers, sampleRows, delimiter,
      createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await audit(db, req, { action: 'import.upload', entityType: 'import', entityId: id, changes: { after: { filename: file.filename, size, headers } } });
    return toDto(row!, await registry.load());
  }

  async function estimateRows(id: string, path: string, size: number, head: string): Promise<number> {
    if (size <= SYNC_COUNT_BYTES) return countDataRows(path);
    const lines = head.split('\n').length;
    void countDataRows(path).then(n => db.update(importJobs).set({ rowCountEstimate: n }).where(eq(importJobs.id, id))).catch(err => app.log.warn({ err, importId: id }, 'row count failed'));
    return Math.round(size / Math.max(1, head.length / lines)) - 1;
  }

  /** Turns `cf:new:<label>:<type>` targets into real definitions and rewrites them as `cf.<key>`. */
  async function materialiseNewFields(mapping: Mapping, req: FastifyRequest): Promise<Mapping> {
    const out: Mapping = { ...mapping };
    for (const [header, target] of Object.entries(mapping)) {
      if (!target?.startsWith('cf:new:')) continue;
      const [, , label, type] = target.split(':') as [string, string, string, CustomFieldType];
      const def = await cfs.create({ label: label.trim(), type, showInTable: false, isSensitive: false }, req, { reuseExisting: true });
      out[header] = `cf.${def.key}`;
    }
    registry.invalidate();
    return out;
  }

  async function setMapping(id: string, body: PutMappingInput, req: FastifyRequest) {
    const row = await getRow(id);
    if (!['uploaded', 'mapped', 'checked'].includes(row.status)) throw conflict('import_not_editable', `Import is ${row.status}`);
    const mapping = await materialiseNewFields(body.mapping, req);
    const resolver = await registry.load();
    const plan = compileMapping(row.headers, mapping, resolver, body.constants);
    const invalid: { row: number; code: string; message: string }[] = [];
    let checked = 0;
    for await (const rec of streamRecords(row.filePath, row.delimiter as Delimiter, { limit: VALIDATE_ROWS })) {
      checked++;
      const r = normaliseImportRow(rec.values, plan, body.options);
      if (!r.ok) invalid.push({ row: rec.line, code: r.code, message: r.message });
    }
    // A new mapping invalidates an earlier check: the outcomes were computed for the old one.
    await db.update(importJobs).set({ mapping, options: body.options, constants: body.constants, status: 'mapped', checkedAt: null, checkCounts: null }).where(eq(importJobs.id, id));
    await audit(db, req, { action: 'import.mapping', entityType: 'import', entityId: id, changes: { after: { mapping, options: body.options, constants: body.constants, checked, invalid: invalid.length } } });
    return { checked, valid: checked - invalid.length, invalid, mapping, options: body.options, constants: body.constants };
  }

  /** Stages every row with its outcome (tracked job `contacts.import_check`) so staff see what apply will do first. */
  async function check(id: string, req: FastifyRequest) {
    const row = await getRow(id);
    if (!['mapped', 'checked'].includes(row.status)) throw conflict('import_not_mapped', row.status === 'uploaded' ? 'Save a mapping before checking' : `Import is ${row.status}`);
    const jobId = await enqueueTrackedJob(app, QUEUES.contactsImportCheck, { importId: id, actor: req.auth }, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, total: row.rowCountEstimate });
    await db.update(importJobs).set({ status: 'checking', jobId, checkedAt: null, checkCounts: null }).where(eq(importJobs.id, id));
    await audit(db, req, { action: 'import.check', entityType: 'import', entityId: id, jobId });
    return { jobId, importId: id };
  }

  async function apply(id: string, req: FastifyRequest) {
    const row = await getRow(id);
    if (row.sourceKind === 'sheet' && row.status !== 'checked') throw conflict('import_not_checked', row.status === 'checking' ? 'The check is still running' : 'Check the rows before importing');
    if (row.sourceKind !== 'sheet' && row.status !== 'mapped' && row.status !== 'checked') throw conflict('import_not_mapped', row.status === 'uploaded' ? 'Save a mapping before applying' : `Import is ${row.status}`);
    const jobId = await enqueueTrackedJob(app, QUEUES.contactsImport, { importId: id, actor: req.auth }, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, total: row.rowCountEstimate });
    await db.update(importJobs).set({ status: 'queued', jobId }).where(eq(importJobs.id, id));
    await audit(db, req, { action: 'import.apply', entityType: 'import', entityId: id, jobId });
    return { jobId, importId: id };
  }

  async function list(q: { cursor?: string | undefined; limit: number; sourceKind?: string | undefined }) {
    const c = decodeCursor<{ t: string; i: string }>(q.cursor);
    const after = c ? or(lt(importJobs.createdAt, new Date(c.t)), and(eq(importJobs.createdAt, new Date(c.t)), lt(importJobs.id, c.i))) : undefined;
    const rows = await db.select().from(importJobs).where(and(after, q.sourceKind ? eq(importJobs.sourceKind, q.sourceKind) : undefined)).orderBy(desc(importJobs.createdAt), desc(importJobs.id)).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const resolver = await registry.load();
    return { data: page.map(r => toDto(r, resolver)), pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.createdAt.toISOString(), i: last.id }) : null } };
  }

  const stagedDto = (r: typeof importStagedRows.$inferSelect) => ({
    rowNumber: r.rowNumber, sheetRow: r.sheetRow, name: r.name, phone: r.phoneE164, email: r.email, outcome: r.outcome as StagedOutcome,
    reason: r.reason, contactId: r.contactId, raw: Object.fromEntries(Object.entries(r.raw).map(([k, v]) => [k, v == null ? '' : String(v)])),
  });

  const outcomeFilter = (outcome: StagedOutcome | StagedGroup | undefined) =>
    outcome === 'clean' ? inArray(importStagedRows.outcome, [...CLEAN_OUTCOMES])
      : outcome === 'removed' ? notInArray(importStagedRows.outcome, [...CLEAN_OUTCOMES])
        : outcome ? eq(importStagedRows.outcome, outcome) : undefined;

  async function staged(id: string, q: { cursor?: string | undefined; limit: number; outcome?: StagedOutcome | StagedGroup | undefined }) {
    await getRow(id);
    const c = decodeCursor<{ r: number }>(q.cursor);
    const where = and(eq(importStagedRows.importJobId, id), outcomeFilter(q.outcome), c ? gt(importStagedRows.rowNumber, c.r) : undefined);
    const rows = await db.select().from(importStagedRows).where(where).orderBy(importStagedRows.rowNumber).limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return { data: page.map(stagedDto), pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ r: last.rowNumber }) : null } };
  }

  const EMAILISH = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const PHONEISH = /^[+\s\d().-]{8,}$/;
  /** True when a would-be header row is really a person: a cell that is an email or a phone number. */
  const looksLikeData = (cells: string[]) => cells.some((c) => EMAILISH.test(c.trim()) || (PHONEISH.test(c.trim()) && c.replace(/\D/g, '').length >= 10));
  /** Column names for a header-less paste, judged from the first rows: Email, Mobile, Name, then Column N. */
  function guessHeaders(first: string[], sample: string[][]): string[] {
    const kind = (i: number) => {
      const vals = sample.map((r) => (r[i] ?? '').trim()).filter(Boolean);
      if (!vals.length) return null;
      if (vals.filter((v) => EMAILISH.test(v)).length >= vals.length / 2) return 'Email';
      if (vals.filter((v) => PHONEISH.test(v) && v.replace(/\D/g, '').length >= 10).length >= vals.length / 2) return 'Mobile';
      return null;
    };
    const used = new Set<string>();
    let nameGiven = false;
    return first.map((_, i) => {
      let h = kind(i);
      if (!h && !nameGiven && sample.some((r) => /[a-zA-Z]{2,}/.test(r[i] ?? ''))) { h = 'Name'; nameGiven = true; }
      h = h ?? `Column ${i + 1}`;
      while (used.has(h)) h = `${h} ${i + 1}`;
      used.add(h);
      return h;
    });
  }

  /**
   * Data Cleaner: text pasted from Google Sheets or Excel (tab separated) or CSV becomes the same CSV
   * snapshot an upload makes, with the pasted row number as its first column. It is then mapped,
   * checked with the owner's rules and reviewed before anything is imported.
   */
  async function paste(body: { text: string; leadSource?: string | undefined; name?: string | undefined }, req: FastifyRequest): Promise<ImportDto> {
    const firstLine = body.text.split(/\r?\n/, 1)[0] ?? '';
    const delimiter = firstLine.includes('\t') ? '\t' : sniffDelimiter(firstLine);
    const rows = parseCsvSync(body.text, { delimiter, relax_column_count: true, relax_quotes: true, skip_empty_lines: false, bom: true }) as string[][];
    const headerRow = detectHeaderRow(rows);
    // A paste that starts with a person instead of column names gets names made from its content.
    const headless = looksLikeData(rows[headerRow - 1] ?? []);
    const table = headless ? [guessHeaders(rows[headerRow - 1] ?? [], rows.slice(headerRow - 1, headerRow + 20)), ...rows] : rows;
    const snap = snapshotTab(table, headerRow, headerRow + 1);
    if (!snap.records.length) throw badRequest('Nothing to clean: paste the header row and at least one row of data');
    const id = newId();
    const path = importFilePath(app, id);
    await mkdir(join(app.config.DATA_DIR, 'imports'), { recursive: true });
    await writeCsv(path, snap.headers, snap.records);
    const { size } = await stat(path);
    const resolver = await registry.load();
    const leadSource = body.leadSource && resolver.byKey('lead_source') ? { 'cf.lead_source': body.leadSource } : null;
    const options: ImportOptions = { lifecycle: 'lead', onConflict: 'skip', matchBy: ['phone'], tags: [], defaultCountry: 'IN', skipSuppressed: true, skipCustomers: true, skipNameSpecialChars: true, cleanerRules: true };
    const [row] = await db.insert(importJobs).values({
      id, filePath: path, originalFilename: body.name ?? `Pasted ${snap.records.length.toLocaleString('en-IN')} rows`, sizeBytes: size, rowCountEstimate: snap.records.length,
      headers: snap.headers, sampleRows: snap.records.slice(0, SAMPLE_PASTE_ROWS).map((r) => toRecord(snap.headers, r)), delimiter: ',',
      sourceKind: 'paste', options, constants: leadSource, createdBy: req.auth?.kind === 'user' ? req.auth.id : null,
    }).returning();
    await audit(db, req, { action: 'import.paste', entityType: 'import', entityId: id, changes: { after: { rows: snap.records.length, headers: snap.headers, leadSource: body.leadSource ?? null } } });
    return toDto(row!, resolver);
  }

  return {
    upload, paste, setMapping, check, apply, list, getRow, staged,
    get: async (id: string) => toDto(await getRow(id), await registry.load()),
    /** Error rows in `row_number` order, keyset-chunked so a million-row failure streams without buffering. */
    async *errors(id: string, chunk = 5_000) {
      let last = 0;
      for (;;) {
        const r = await db.execute(sql`select row_number, error_code, message, raw from import_row_errors where import_job_id = ${id} and row_number > ${last} order by row_number limit ${chunk}`);
        const rows = r.rows as { row_number: number; error_code: string; message: string | null; raw: Record<string, string> }[];
        for (const x of rows) yield x;
        if (rows.length < chunk) return;
        last = rows[rows.length - 1]!.row_number;
      }
    },
    /** Staged rows in `row_number` order for the CSV download, keyset-chunked; `clean` / `removed` are the two halves of a Data Cleaner result. */
    async *stagedRows(id: string, outcome: StagedOutcome | StagedGroup | undefined, chunk = 5_000) {
      let last = 0;
      const filter = outcomeFilter(outcome);
      for (;;) {
        const rows = await db.select().from(importStagedRows)
          .where(and(eq(importStagedRows.importJobId, id), filter, gt(importStagedRows.rowNumber, last)))
          .orderBy(importStagedRows.rowNumber).limit(chunk);
        for (const x of rows) yield stagedDto(x);
        if (rows.length < chunk) return;
        last = rows[rows.length - 1]!.rowNumber;
      }
    },
  };
}
