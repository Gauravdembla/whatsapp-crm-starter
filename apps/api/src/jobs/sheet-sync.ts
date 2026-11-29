import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { sheetSyncService } from '../modules/sheet-sync/service.js';
import { importHistory, importPayments, importSuppressions } from '../modules/sheet-sync/import.js';
import { importSenders } from '../modules/sheet-sync/senders.js';

/**
 * Re-reads the configured spreadsheets. Every import is idempotent, so a sync only picks up what
 * is new: a date tab added since last time, fresh unsubscribers, payments not seen before.
 */
registerJob<{ jobId?: string; sourceIds: string[]; tabs?: string[] }>({
  queue: QUEUES.sheetSync,
  // Sync all reads ~4.6M history rows; it took 14 of pg-boss's default 15 minutes on 26 Sep.
  options: { expireInSeconds: 3600, retryLimit: 1, retryDelay: 60 },
  // Each sheet syncs on its own (the owner, 3 Oct 2026): up to three at once, so Unsubscribers need not wait for a dates sheet.
  workOptions: { batchSize: 1, localConcurrency: 3 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, sourceIds, tabs } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      const svc = sheetSyncService(app);
      const configured = await svc.load();
      const results: Record<string, unknown> = {};
      let done = 0;
      try {
        for (const id of sourceIds) {
          const source = configured.find((s) => s.id === id);
          if (!source) { results[id] = { skipped: 'no longer configured' }; continue; }
          const result = source.kind === 'history'
            ? await importHistory(app, source.spreadsheetId, tabs ?? source.tab ?? undefined, async (n) => { if (jobId && tabs) await jobProgress(app.db, jobId, n, 0, tabs.length); })
            : source.kind === 'suppressions'
              ? await importSuppressions(app, source.spreadsheetId, source.tab!)
              : source.kind === 'senders'
                ? await importSenders(app, source.id, source.spreadsheetId, source.tab!)
                : await importPayments(app, source.spreadsheetId, source.tab!);
          results[id] = result;
          await svc.recordResult(id, { ...result });
          done++;
          if (jobId && !tabs) await jobProgress(app.db, jobId, done, 0, sourceIds.length);
        }
        if (jobId) await jobDone(app.db, jobId, results);
      } catch (err) {
        app.log.error({ err }, 'sheets.sync failed');
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
        throw err;
      }
    }
  },
});
