import { mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { importJobs, sheetImportSources, sheetImportTabs } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { getGoogleSheetsClient, GoogleSheetsAccessError, loadGoogleSheetsSettings } from '../lib/google-sheets.js';
import { isJobCancelled, jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { compileMapping } from '../modules/imports/mapping.js';
import { SAMPLE_ROWS, toRecord } from '../modules/imports/csv.js';
import { importOptions, type Constants, type Mapping } from '../modules/imports/schemas.js';
import { dataImportService } from '../modules/data-import/service.js';
import { detectHeaderRow, snapshotTab, writeCsv } from '../modules/data-import/sheet-read.js';
import { executeCheck } from './contacts-import-check.js';
import { executeImport, type ImportJobData } from './contacts-import.js';

const PAUSE_POLL_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sheet imports skip existing leads and customers unless the saved options say otherwise. */
const sheetDefaults = (saved: Record<string, unknown> | null) => importOptions.parse({ onConflict: 'skip', skipCustomers: true, skipNameSpecialChars: true, ...(saved ?? {}) });

interface RunResult extends Record<string, unknown> { rows: number; fromRow: number; toRow: number; status: string; noNewRows: boolean }

/**
 * One tab, end to end: read it, snapshot the new rows to CSV, apply the sheet's saved mapping when
 * it still fits, check every row, and import at once only when asked to and the check is clean.
 * The queue is a single worker, so tabs are read one after another.
 */
export async function runDataImport(app: FastifyInstance, data: ImportJobData): Promise<RunResult> {
  const [imp] = await app.db.select().from(importJobs).where(eq(importJobs.id, data.importId)).limit(1);
  if (!imp || !imp.sheetSourceId || !imp.sheetTab) throw new Error(`sheet import ${data.importId} not found`);
  const [source] = await app.db.select().from(sheetImportSources).where(eq(sheetImportSources.id, imp.sheetSourceId)).limit(1);
  if (!source) throw new Error('The sheet was removed from Data Import');
  const [log] = await app.db.select().from(sheetImportTabs).where(and(eq(sheetImportTabs.sourceId, source.id), eq(sheetImportTabs.tab, imp.sheetTab))).limit(1);

  const client = await getGoogleSheetsClient(app);
  const rows = await client.readTab(source.spreadsheetId, imp.sheetTab).catch(async (e: unknown) => {
    if (e instanceof GoogleSheetsAccessError) throw new Error(`Google would not open "${source.label}": share it with ${(await loadGoogleSheetsSettings(app)).config.clientEmail ?? 'the CRM\'s Google account'} as Viewer (${e.message})`);
    throw e;
  });
  const headerRow = imp.headerRow ?? log?.headerRow ?? detectHeaderRow(rows);
  const fromRow = imp.fromRow ?? Math.max((log?.lastRow ?? 0) + 1, headerRow + 1);
  const snap = snapshotTab(rows, headerRow, fromRow);
  if (!snap.records.length) {
    await app.db.update(importJobs).set({ status: 'succeeded', headerRow, fromRow: snap.fromRow, toRow: log?.lastRow ?? headerRow, rowCountEstimate: 0, finishedAt: new Date(), checkCounts: { read: 0 } }).where(eq(importJobs.id, imp.id));
    return { rows: 0, fromRow: snap.fromRow, toRow: log?.lastRow ?? headerRow, status: 'succeeded', noNewRows: true };
  }
  await mkdir(dirname(imp.filePath), { recursive: true });
  await writeCsv(imp.filePath, snap.headers, snap.records);
  const { size } = await stat(imp.filePath);
  const sampleRows = snap.records.slice(0, SAMPLE_ROWS).map((r) => toRecord(snap.headers, r));
  await app.db.update(importJobs).set({
    status: 'uploaded', headers: snap.headers, sampleRows, rowCountEstimate: snap.records.length, sizeBytes: size, headerRow, fromRow: snap.fromRow, toRow: snap.toRow,
  }).where(eq(importJobs.id, imp.id));
  await jobProgress(app.db, data.jobId, 0, 0, snap.records.length);

  // The sheet's saved mapping runs the check without a person, when it still fits this header.
  const resolver = await customFieldRegistry(app).load();
  const mapping = (source.savedMapping ?? null) as Mapping | null;
  if (!mapping) return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: 'uploaded', noNewRows: false };
  const constants = (source.savedConstants ?? {}) as Constants;
  const options = sheetDefaults(source.savedOptions);
  const fits = mapping && Object.keys(mapping).every((h) => snap.headers.includes(h));
  if (!fits) {
    await app.db.update(importJobs).set({ error: 'The saved mapping no longer fits this tab: some mapped columns are missing. Map it again.' }).where(eq(importJobs.id, imp.id));
    return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: 'uploaded', noNewRows: false };
  }
  try { compileMapping(snap.headers, mapping, resolver, constants); }
  catch (e) {
    await app.db.update(importJobs).set({ error: `The saved mapping no longer works: ${(e as Error).message}. Map it again.` }).where(eq(importJobs.id, imp.id));
    return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: 'uploaded', noNewRows: false };
  }
  await app.db.update(importJobs).set({ mapping, options, constants, status: 'mapped' }).where(eq(importJobs.id, imp.id));
  const check = await executeCheck(app, data);
  if (check.cancelled) return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: 'mapped', noNewRows: false };
  if (!imp.autoApply || (check.conflict ?? 0) > 0) return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: 'checked', noNewRows: false };
  await app.db.update(importJobs).set({ status: 'queued' }).where(eq(importJobs.id, imp.id));
  const result = await executeImport(app, data);
  return { rows: snap.records.length, fromRow: snap.fromRow, toRow: snap.toRow, status: result.cancelled ? 'cancelled' : 'succeeded', noNewRows: false, ...result };
}

registerJob<ImportJobData>({
  queue: QUEUES.dataImportRun,
  // One tab at a time: Google is read once per tab, never in parallel, and a paused queue simply waits.
  options: { policy: 'singleton', retryLimit: 0, expireInSeconds: 6 * 3600 },
  workOptions: { batchSize: 1, pollingIntervalSeconds: 3 },
  async handler(app, jobs) {
    const svc = dataImportService(app);
    for (const j of jobs) {
      while (await svc.isPaused()) {
        if (await isJobCancelled(app.db, j.data.jobId)) break;
        await sleep(PAUSE_POLL_MS);
      }
      if (await isJobCancelled(app.db, j.data.jobId)) {
        await app.db.update(importJobs).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(importJobs.id, j.data.importId));
        continue;
      }
      await jobStarted(app.db, j.data.jobId);
      try {
        const result = await runDataImport(app, j.data);
        await jobDone(app.db, j.data.jobId, result);
      } catch (err) {
        const message = (err as Error).message;
        app.log.error({ err, importId: j.data.importId }, 'data import failed');
        await app.db.update(importJobs).set({ status: 'failed', error: message, finishedAt: new Date() }).where(eq(importJobs.id, j.data.importId));
        await jobFailed(app.db, j.data.jobId, message);
      }
    }
  },
});
