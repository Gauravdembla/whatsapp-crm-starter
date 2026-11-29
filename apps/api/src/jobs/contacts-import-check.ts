import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { importJobs } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { audit } from '../lib/audit.js';
import { isJobCancelled, jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { customFieldRegistry } from '../modules/custom-fields/registry.js';
import { streamRecords, type CsvRecord, type Delimiter } from '../modules/imports/csv.js';
import { compileMapping } from '../modules/imports/mapping.js';
import { importOptions, type Constants, type ImportOptions, type Mapping } from '../modules/imports/schemas.js';
import { checkImportChunk, type CheckCounts, type ImportContext } from './import-chunk.js';
import { IMPORT_CHUNK, type ImportJobData } from './contacts-import.js';

const addCounts = (a: CheckCounts, b: CheckCounts): CheckCounts => {
  const out: CheckCounts = { ...a };
  for (const [k, v] of Object.entries(b)) out[k as keyof CheckCounts] = (out[k as keyof CheckCounts] ?? 0) + (v ?? 0);
  return out;
};

/** Stages every row of the file with its outcome; nothing is written to contacts. Re-running replaces the earlier check. */
export async function executeCheck(app: FastifyInstance, data: ImportJobData): Promise<CheckCounts & { cancelled: boolean }> {
  const [imp] = await app.db.select().from(importJobs).where(eq(importJobs.id, data.importId)).limit(1);
  if (!imp) throw new Error(`import ${data.importId} not found`);
  if (!imp.mapping) throw new Error('import has no mapping');
  const resolver = await customFieldRegistry(app).load();
  const options: ImportOptions = importOptions.parse(imp.options ?? {});
  const ctx: ImportContext = {
    app, importId: imp.id, actor: data.actor, options, headers: imp.headers, mode: 'check', seen: { phones: new Set(), emails: new Set() },
    plan: compileMapping(imp.headers, imp.mapping as Mapping, resolver, (imp.constants ?? {}) as Constants), withActivities: false,
  };
  await app.db.execute(sql`delete from import_staged_rows where import_job_id = ${imp.id}`);
  await app.db.update(importJobs).set({ status: 'checking', checkedAt: null, checkCounts: null }).where(eq(importJobs.id, imp.id));
  let counts: CheckCounts = {};
  let processed = 0, cancelled = false;
  let buffer: CsvRecord[] = [];
  const flush = async () => {
    if (!buffer.length) return;
    counts = addCounts(counts, await checkImportChunk(ctx, buffer));
    processed += buffer.length;
    buffer = [];
    await jobProgress(app.db, data.jobId, processed, 0, Math.max(imp.rowCountEstimate ?? 0, processed));
  };
  for await (const rec of streamRecords(imp.filePath, imp.delimiter as Delimiter)) {
    buffer.push(rec);
    if (buffer.length < IMPORT_CHUNK) continue;
    if (await isJobCancelled(app.db, data.jobId)) { cancelled = true; buffer = []; break; }
    await flush();
  }
  if (!cancelled) await flush();
  await app.db.update(importJobs).set(cancelled ? { status: 'mapped' } : { status: 'checked', checkedAt: new Date(), checkCounts: counts as Record<string, number> }).where(eq(importJobs.id, imp.id));
  await audit(app.db, { auth: data.actor }, { action: 'import.check', entityType: 'import', entityId: imp.id, jobId: data.jobId, changes: { ...counts, cancelled } });
  return { ...counts, cancelled };
}

export async function runCheck(app: FastifyInstance, data: ImportJobData) {
  if (await isJobCancelled(app.db, data.jobId)) {
    await app.db.update(importJobs).set({ status: 'mapped' }).where(eq(importJobs.id, data.importId));
    return null;
  }
  await jobStarted(app.db, data.jobId);
  try {
    const result = await executeCheck(app, data);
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
  queue: QUEUES.contactsImportCheck, options: { retryLimit: 0, expireInSeconds: 6 * 3600 },
  async handler(app, jobs) { for (const j of jobs) await runCheck(app, j.data); },
});
