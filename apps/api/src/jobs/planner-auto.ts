import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { autoPlan } from '../modules/planner/auto.js';

/**
 * the owner (8 Oct 2026): the plan is ready before he arrives. 13 Oct: every hour, so a second webinar or a changed time
 * (read from the Current Webinar sheet) gets its plan too; a plan is built once the webinar is within 12 hours.
 */
registerJob<{ jobId?: string }>({
  queue: QUEUES.plannerAuto,
  options: { policy: 'singleton', retryLimit: 1, retryDelay: 300, expireInSeconds: 600 },
  cron: { expression: '35 * * * *', tz: 'Asia/Kolkata' },
  async handler(app) {
    const r = await autoPlan(app);
    app.log.info(r, r.error ? 'planner.auto failed' : r.skipped ? 'planner.auto skipped' : 'planner.auto created a plan');
  },
});
