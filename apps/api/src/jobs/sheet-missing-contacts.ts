import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobProgress, jobStarted } from '../lib/jobs.js';
import { sheetSyncService } from '../modules/sheet-sync/service.js';
import { addMissingContacts } from '../modules/sheet-sync/missing-contacts.js';

registerJob<{ jobId?: string; sourceId: string; tab: string; dryRun: boolean }>({
  queue: QUEUES.sheetMissingContacts,
  options: { policy: 'stately', retryLimit: 0, expireInSeconds: 1800 },
  workOptions: { batchSize: 1 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, sourceId, tab, dryRun } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const src = (await sheetSyncService(app).load()).find((s) => s.id === sourceId);
        if (!src) throw new Error('This sheet is no longer set up in Sheet sync');
        const result = await addMissingContacts(app, src, tab, dryRun, async (done, total) => { if (jobId) await jobProgress(app.db, jobId, done, 0, total); });
        if (jobId) await jobDone(app.db, jobId, { ...result });
      } catch (err) {
        app.log.error({ err, sourceId, tab }, 'sheets.missing_contacts failed');
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
        throw err;
      }
    }
  },
});
