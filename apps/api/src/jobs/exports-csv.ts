import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { format } from '@fast-csv/format';
import { csvSafe } from '../lib/csv.js';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { contacts, exports as exportsTable } from '@aoe/db';
import { toLegacyDigits } from '@aoe/normaliser';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import type { AuthContext } from '../plugins/auth.js';
import { isJobCancelled, jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { readOne } from '../modules/contacts/custom-values.js';
import type { ContactRow } from '../modules/contacts/dto.js';
import { resolveTarget, type BulkTarget } from '../modules/contacts/service.js';
import { customFieldRegistry, type FieldDef, type FieldResolver } from '../modules/custom-fields/registry.js';
import type { ExportCoreField } from '../modules/exports/schemas.js';

export const EXPORT_PAGE = 5_000;
export interface ExportJobData extends Record<string, unknown> { jobId: string; exportId: string; actor: AuthContext | null }
interface ExportParams { target: BulkTarget; fields: string[] }

type Cell = string | number | boolean | null;
const iso = (d: Date | null) => (d ? d.toISOString() : '');
const CORE: Record<ExportCoreField, (r: ContactRow, tags: string | null) => Cell> = {
  id: r => r.id, name: r => r.name, email: r => r.email, phone: r => r.phoneE164, phoneLegacy: r => (r.phoneE164 ? toLegacyDigits(r.phoneE164) : null),
  whatsapp: r => r.whatsappE164 ?? r.phoneE164, lifecycle: r => r.lifecycle, tags: (_r, tags) => tags ?? '', waExportCount: r => r.waExportCount,
  lastWaExportAt: r => iso(r.lastWaExportAt), waBatchLabel: r => r.waBatchLabel, suppressed: r => r.suppressedAt !== null, createdAt: r => iso(r.createdAt), updatedAt: r => iso(r.updatedAt),
};

interface Column { header: string; value: (r: ContactRow, tags: string | null) => Cell }
/** Core fields keep their API name as the header; custom fields use the definition label. Unknown fields were rejected at create time. */
function columnsFor(fields: string[], resolver: FieldResolver): Column[] {
  return fields.map((f): Column => {
    if (f.startsWith('cf.')) {
      const def = resolver.resolve(f.slice(3)) as FieldDef;
      return { header: def.label, value: r => readOne(r, def) };
    }
    return { header: f, value: CORE[f as ExportCoreField] };
  });
}

/** Written with a literal `contacts.id`: Drizzle strips the table qualifier in a single-table select list, which would bind `"id"` to `tags.id` inside the subquery. */
const TAGS_EXPR = sql<string | null>`(select string_agg(t.name, '|' order by t.name) from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = contacts.id)`;

/** Keyset walk on the primary key, 5k rows per page, streamed through fast-csv with back-pressure. */
export async function writeContactsCsv(app: FastifyInstance, data: ExportJobData, params: ExportParams, filePath: string): Promise<{ rowCount: number; cancelled: boolean }> {
  const resolver = await customFieldRegistry(app).load();
  const predicate = resolveTarget(params.target, resolver);
  const columns = columnsFor(params.fields, resolver);
  const wantTags = params.fields.includes('tags');
  const csv = format({ headers: columns.map(c => c.header) });
  const pump = pipeline(csv, createWriteStream(filePath));
  let last: string | null = null, rowCount = 0, cancelled = false;
  for (;;) {
    if (await isJobCancelled(app.db, data.jobId)) { cancelled = true; break; }
    const rows = await app.db.select({ c: contacts, tags: wantTags ? TAGS_EXPR : sql<string | null>`null` }).from(contacts)
      .where(and(predicate, last ? sql`${contacts.id} > ${last}::uuid` : undefined)).orderBy(asc(contacts.id)).limit(EXPORT_PAGE);
    for (const r of rows) {
      if (!csv.write(columns.map(col => csvSafe(col.value(r.c, r.tags))))) await new Promise<void>(res => csv.once('drain', () => res()));
      rowCount++;
    }
    await jobProgress(app.db, data.jobId, rowCount);
    if (rows.length < EXPORT_PAGE) break;
    last = rows[rows.length - 1]!.c.id;
  }
  csv.end();
  await pump;
  return { rowCount, cancelled };
}

export async function runContactsExport(app: FastifyInstance, data: ExportJobData) {
  const [e] = await app.db.select().from(exportsTable).where(eq(exportsTable.id, data.exportId)).limit(1);
  if (!e) throw new Error(`export ${data.exportId} not found`);
  if (await isJobCancelled(app.db, data.jobId)) { await app.db.update(exportsTable).set({ status: 'cancelled' }).where(eq(exportsTable.id, e.id)); return null; }
  await jobStarted(app.db, data.jobId);
  const dir = join(app.config.DATA_DIR, 'exports');
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, `${e.id}.csv`);
  await app.db.update(exportsTable).set({ status: 'running' }).where(eq(exportsTable.id, e.id));
  try {
    const r = await writeContactsCsv(app, data, e.params as unknown as ExportParams, filePath);
    if (r.cancelled) { await app.db.update(exportsTable).set({ status: 'cancelled' }).where(eq(exportsTable.id, e.id)); return r; }
    await app.db.update(exportsTable).set({ status: 'succeeded', filePath, rowCount: r.rowCount }).where(eq(exportsTable.id, e.id));
    await jobDone(app.db, data.jobId, { rowCount: r.rowCount, filePath });
    return r;
  } catch (err) {
    await app.db.update(exportsTable).set({ status: 'failed', error: (err as Error).message }).where(eq(exportsTable.id, e.id));
    await jobFailed(app.db, data.jobId, (err as Error).message);
    throw err;
  }
}

registerJob<ExportJobData>({
  queue: QUEUES.exportsCsv, options: { retryLimit: 1, retryDelay: 30, expireInSeconds: 3600 },
  async handler(app, jobs) { for (const j of jobs) await runContactsExport(app, j.data); },
});
