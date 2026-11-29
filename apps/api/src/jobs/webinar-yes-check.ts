import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { runYesCheck } from '../modules/webinar-yes/check.js';
import { loadYesSettings, saveYesSettings } from '../modules/webinar-yes/settings.js';
import { sendMissing } from '../modules/webinar-yes/send.js';

/**
 * Every minute: people who pressed "Yes, I'll attend" for the current or next webinar, checked
 * against Master Leads Data under that webinar's tag. Report-only until a webhook is set up.
 */
registerJob<Record<string, never>>({
  queue: QUEUES.webinarYesCheck,
  options: { retryLimit: 0, expireInSeconds: 300, policy: 'singleton' },
  cron: { expression: '* * * * *' },
  async handler(app, jobs) {
    for (const _ of jobs) {
      const s = await loadYesSettings(app);
      if (!s.enabled) return;
      try {
        const r = await runYesCheck(app);
        const delivery = s.mode === 'send' && s.webhookUrl ? await sendMissing(app, s.webhookUrl, { windows: r.tags }) : null;
        await saveYesSettings(app, { lastRun: { at: r.checkedAt, ok: true, error: null, tags: r.tags, delivery } });
      } catch (err) {
        // Kept on the settings row so the Yes-press check page shows it; the next run tries again.
        app.log.error({ err }, 'webinar yes check failed');
        await saveYesSettings(app, { lastRun: { at: new Date().toISOString(), ok: false, error: (err as Error).message.slice(0, 500), tags: [] } });
      }
    }
  },
});
