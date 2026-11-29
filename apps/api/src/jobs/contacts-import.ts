import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { importJobs, importStagedRows, sheetImportSources, sheetImportTabs } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import type { AuthContext } from '../plugins/auth.js';
import { audit } from '../lib/audit.js';
import { isJobCancelled, jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { streamRecords, type CsvRecord, type Delimiter } from '../modules/imports/csv.js';
import { compileMapping } from '../modules/imports/mapping.js';
import { importOptions, type Constants, type ImportOptions, type Mapping } from '../modules/imports/schemas.js';
import type { ImportRow } from '../modules/imports/mapping.js';
import { applyImportChunk, applyStagedChunk, type ChunkStats, type ImportContext } from './import-chunk.js';
import { ANALYZE_ABOVE } from './contacts-bulk-op.js';

export const IMPORT_CHUNK = 2_000;
export interface ImportJobData extends Record<string, unknown> { jobId: string; importId: string; actor: AuthContext | null }
export interface ImportResult extends ChunkStats, Record<string, unknown> { processed: number; cancelled: boolean }

const add = (a: ChunkStats, b: ChunkStats): ChunkStats => ({ inserted: a.inserted + b.inserted, updated: a.updated + b.updated, skipped: a.skipped + b.skipped, errored: a.errored + b.errored });

/** Streams the CSV in 2k-record chunks; each chunk commits on its own so a failure or cancellation keeps what was done. */
export async function executeImport(app: FastifyInstance, data: ImportJobData): Promise<ImportResult> {
  const [imp] = await app.db.select().from(importJobs).where(eq(importJobs.id, data.importId)).limit(1);
  if (!imp) throw new Error(`import ${data.importId} not found`);
  if (!imp.mapping) throw new Error('import has no mapping');
  const resolver = await customFieldRegistry(app).load();
  const options: ImportOptions = importOptions.parse(imp.options ?? {});
  const source = imp.sheetSourceId ? (await app.db.select({ label: sheetImportSources.label }).from(sheetImportSources).where(eq(sheetImportSources.id, imp.sheetSourceId)).limit(1))[0] : undefined;
  const ctx: ImportContext = {
    app, importId: imp.id, actor: data.actor, options, headers: imp.headers, plan: compileMapping(imp.headers, imp.mapping as Mapping, resolver, (imp.constants ?? {}) as Constants),
    withActivities: (imp.rowCountEstimate ?? 0) <= app.config.ACTIVITY_BULK_THRESHOLD,
    ...(source ? { activityTitle: `Imported from Google Sheet ${source.label} / ${imp.sheetTab ?? ''}` } : {}),
  };
  await app.db.update(importJobs).set({ status: 'running', inserted: 0, updated: 0, skipped: 0, errored: 0 }).where(eq(importJobs.id, imp.id));
  let stats: ChunkStats = { inserted: 0, updated: 0, skipped: 0, errored: 0 };
  let processed = 0, cancelled = false;
  const progress = () => jobProgress(app.db, data.jobId, processed, stats.errored, Math.max(imp.rowCountEstimate ?? 0, processed));
  if (imp.checkedAt) {
    // A checked import writes what the check decided: only the staged insert/update rows, in row order.
    let last = 0;
    for (;;) {
      if (await isJobCancelled(app.db, data.jobId)) { cancelled = true; break; }
      const rows = await app.db.select().from(importStagedRows)
        .where(and(eq(importStagedRows.importJobId, imp.id), inArray(importStagedRows.outcome, ['insert', 'update']), gt(importStagedRows.rowNumber, last)))
        .orderBy(importStagedRows.rowNumber).limit(IMPORT_CHUNK);
      if (!rows.length) break;
      stats = add(stats, await applyStagedChunk(ctx, rows.map(r => ({ rowNumber: r.rowNumber, raw: r.raw as Record<string, string>, row: r.row as unknown as ImportRow, outcome: r.outcome as 'insert' | 'update', contactId: r.contactId }))));
      processed += rows.length;
      last = rows[rows.length - 1]!.rowNumber;
      await progress();
      if (rows.length < IMPORT_CHUNK) break;
    }
  } else {
    let buffer: CsvRecord[] = [];
    const flush = async () => {
      if (!buffer.length) return;
      stats = add(stats, await applyImportChunk(ctx, buffer));
      processed += buffer.length;
      buffer = [];
      await progress();
    };
    for await (const rec of streamRecords(imp.filePath, imp.delimiter as Delimiter)) {
      buffer.push(rec);
      if (buffer.length < IMPORT_CHUNK) continue;
      if (await isJobCancelled(app.db, data.jobId)) { cancelled = true; buffer = []; break; }
      await flush();
    }
    if (!cancelled) await flush();
  }
  if (stats.inserted + stats.updated > ANALYZE_ABOVE) await app.db.execute(sql`analyze contacts`);
  await app.db.update(importJobs).set({ status: cancelled ? 'cancelled' : 'succeeded', finishedAt: new Date() }).where(eq(importJobs.id, imp.id));
  if (!cancelled && imp.sheetSourceId && imp.sheetTab && imp.toRow) await advanceWatermark(app, imp);
  await audit(app.db, { auth: data.actor }, { action: 'import.run', entityType: 'import', entityId: imp.id, jobId: data.jobId, changes: { ...stats, processed, cancelled } });
  return { ...stats, processed, cancelled };
}

/** The tab's row log moves to the last row this import took, and the sheet remembers the mapping for next time. */
async function advanceWatermark(app: FastifyInstance, imp: typeof importJobs.$inferSelect) {
  await app.db.insert(sheetImportTabs).values({
    sourceId: imp.sheetSourceId!, tab: imp.sheetTab!, headerRow: imp.headerRow ?? 1, header: imp.headers.filter(h => h !== '__sheet_row'), lastRow: imp.toRow!, lastImportJobId: imp.id, updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [sheetImportTabs.sourceId, sheetImportTabs.tab],
    set: { headerRow: imp.headerRow ?? 1, header: imp.headers.filter(h => h !== '__sheet_row'), lastRow: sql`greatest(${sheetImportTabs.lastRow}, ${imp.toRow!})`, lastImportJobId: imp.id, updatedAt: new Date() },
  });
  await app.db.update(sheetImportSources).set({ lastUsedAt: new Date(), savedMapping: imp.mapping, savedOptions: imp.options, savedConstants: imp.constants }).where(eq(sheetImportSources.id, imp.sheetSourceId!));
}

export async function runImport(app: FastifyInstance, data: ImportJobData): Promise<ImportResult | null> {
  if (await isJobCancelled(app.db, data.jobId)) {
    await app.db.update(importJobs).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(importJobs.id, data.importId));
    return null;
  }
  await jobStarted(app.db, data.jobId);
  try {
    const result = await executeImport(app, data);
    if (!result.cancelled) await jobDone(app.db, data.jobId, result);
    return result;
  } catch (err) {
    const message = (err as Error).message;
    await app.db.update(importJobs).set({ status: 'failed', error: message, finishedAt: new Date() }).where(eq(importJobs.id, data.importId));
    await jobFailed(app.db, data.jobId, message);
    throw err;
  }
}

registerJob<ImportJobData>({
  queue: QUEUES.contactsImport, options: { retryLimit: 0, expireInSeconds: 12 * 3600 },
  async handler(app, jobs) { for (const j of jobs) await runImport(app, j.data); },
});
