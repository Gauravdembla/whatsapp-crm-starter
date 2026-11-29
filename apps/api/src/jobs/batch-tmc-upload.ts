import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobStarted } from '../lib/jobs.js';
import { uploadToTmc } from '../modules/tmc/upload.js';

/** A run's rows to tmc campaign_data (14 Oct 2026), after the sheet or on demand; each batch keeps its own result. */
registerJob<{ jobId?: string; runId: string; batchIds?: string[] | null }>({
  queue: QUEUES.batchTmcUpload,
  options: { retryLimit: 0, expireInSeconds: 1800 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, runId, batchIds } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const r = await uploadToTmc(app, runId, batchIds ?? null, jobId ?? null);
        if (jobId) await (r.failed.length ? jobFailed(app.db, jobId, `${r.failed.length} of ${r.batches} batches not accepted by tmc: ${r.failed.slice(0, 5).join(', ')}`) : jobDone(app.db, jobId, { ...r }));
      } catch (err) {
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
        throw err;
      }
    }
  },
});
