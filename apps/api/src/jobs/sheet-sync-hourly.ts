import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { AUTO_SYNC_CRON } from '../modules/sheet-sync/schemas.js';
import { sheetSyncService } from '../modules/sheet-sync/service.js';

/** the owner (13 Oct 2026): payments, unsubscribers and the WABA sender sheet sync every hour at :05 without anyone pressing Sync. */
registerJob<{ jobId?: string }>({
  queue: QUEUES.sheetSyncHourly,
  options: { policy: 'singleton', retryLimit: 0, expireInSeconds: 300 },
  cron: { expression: AUTO_SYNC_CRON, tz: 'Asia/Kolkata' },
  async handler(app) {
    const r = await sheetSyncService(app).runAuto();
    if (r) app.log.info(r, r.error ? 'sheets.sync_hourly failed' : 'sheets.sync_hourly queued');
  },
});
