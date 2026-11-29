import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobStarted } from '../lib/jobs.js';
import { plannerService } from '../modules/planner/service.js';

/** Counts what every data set can supply, reads registrations and the WABA pool, and stores the suggestion. */
/** Picks a plan's WABA numbers again (live Meta check, rotation) off the request, so the browser need not wait ~30 s. */
registerJob<{ jobId?: string; planId: string }>({
  queue: QUEUES.plannerWabaResuggest,
  options: { retryLimit: 0, expireInSeconds: 600 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, planId } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      const svc = plannerService(app);
      try {
        await svc.buildWaba(planId);
        if (jobId) await jobDone(app.db, jobId, { planId });
      } catch (err) {
        app.log.error({ err, planId }, 'planner.waba_resuggest failed');
        await svc.wabaFailed(planId, (err as Error).message);
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
      }
    }
  },
});

registerJob<{ jobId?: string; planId: string }>({
  queue: QUEUES.plannerSuggest,
  options: { retryLimit: 0, expireInSeconds: 600 },
  async handler(app, jobs) {
    for (const j of jobs) {
      const { jobId, planId } = j.data;
      if (jobId) await jobStarted(app.db, jobId);
      const svc = plannerService(app);
      try {
        await svc.build(planId);
        if (jobId) await jobDone(app.db, jobId, { planId });
      } catch (err) {
        app.log.error({ err, planId }, 'planner.suggest failed');
        await svc.failed(planId, (err as Error).message);
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
      }
    }
  },
});
