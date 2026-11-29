import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobStarted } from '../lib/jobs.js';
import { refreshWabaRegistry } from '../modules/waba-numbers/registry.js';
import { loadWabaSettings, saveWabaSettings } from '../modules/waba-numbers/settings.js';

/** Every 30 minutes: numbers and BMs from the WABA Details sheet, quality, status and BM limit from Meta. */
registerJob<{ jobId?: string }>({
  queue: QUEUES.wabaRegistryRefresh,
  options: { retryLimit: 0, expireInSeconds: 600, policy: 'singleton' },
  cron: { expression: '*/30 * * * *' },
  async handler(app, jobs) {
    for (const j of jobs) {
      const jobId = j.data?.jobId;
      if (!jobId && !(await loadWabaSettings(app)).enabled) return;
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const r = await refreshWabaRegistry(app);
        if (jobId) await jobDone(app.db, jobId, { numbers: r.numbers, errors: r.errors.length });
      } catch (err) {
        app.log.error({ err }, 'waba registry refresh failed');
        await saveWabaSettings(app, { lastRun: { checkedAt: new Date().toISOString(), numbers: 0, bms: {}, errors: [(err as Error).message.slice(0, 300)] } });
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
      }
    }
  },
});
