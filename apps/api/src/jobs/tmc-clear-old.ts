import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { loadTmcSettings } from '../modules/tmc/settings.js';
import { clearOldFromTmc } from '../modules/tmc/upload.js';

/** the owner (15 Oct 2026): campaigns older than a couple of days leave tmc's dashboard by themselves, every night. 01:40 IST keeps clear of the day's run around 03:00. */
registerJob<{ jobId?: string }>({
  queue: QUEUES.tmcClearOld,
  options: { policy: 'singleton', retryLimit: 0, expireInSeconds: 1800 },
  cron: { expression: '40 1 * * *', tz: 'Asia/Kolkata' },
  async handler(app) {
    if (!(await loadTmcSettings(app)).deleteEnabled) return;
    const r = await clearOldFromTmc(app);
    app.log.info(r, r.error ? 'tmc.clear_old failed' : 'tmc.clear_old done');
  },
});
