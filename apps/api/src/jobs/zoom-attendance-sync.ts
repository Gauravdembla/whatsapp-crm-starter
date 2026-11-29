import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { jobDone, jobFailed, jobStarted } from '../lib/jobs.js';
import { syncZoomAttendance } from '../modules/zoom-attendance/sync.js';
import { loadZoomSettings, saveZoomSettings } from '../modules/zoom-attendance/settings.js';

/**
 * Every 15 minutes: webinar tabs that are new (or changed size) in the Zoom Fetch sheet are imported; the rest
 * are not read. The team's automation adds a tab after each webinar, so it arrives without anyone pressing sync.
 */
registerJob<{ jobId?: string }>({
  queue: QUEUES.zoomAttendanceSync,
  options: { retryLimit: 0, expireInSeconds: 900, policy: 'singleton' },
  cron: { expression: '*/15 * * * *' },
  async handler(app, jobs) {
    for (const j of jobs) {
      const jobId = j.data?.jobId;
      if (!jobId && !(await loadZoomSettings(app)).enabled) return;
      if (jobId) await jobStarted(app.db, jobId);
      try {
        const r = await syncZoomAttendance(app);
        if (jobId) await jobDone(app.db, jobId, { ...r });
      } catch (err) {
        app.log.error({ err }, 'zoom attendance sync failed');
        await saveZoomSettings(app, { lastRun: { checkedAt: new Date().toISOString(), ok: false, tabs: 0, imported: 0, unchanged: 0, failed: 0, left: 0, errors: [(err as Error).message.slice(0, 300)] } });
        if (jobId) await jobFailed(app.db, jobId, (err as Error).message);
      }
    }
  },
});
