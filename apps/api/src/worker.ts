import { buildApp } from './app.js';
import { allJobs } from './jobs/index.js';
import { ensureQueue, syncQueueSettings } from './plugins/boss.js';
import type { Job } from 'pg-boss';

const app = await buildApp({ startBoss: true });
const only = app.config.WORKER_QUEUES === 'all' ? null : new Set(app.config.WORKER_QUEUES.split(',').map(s => s.trim()));

for (const def of allJobs()) {
  if (only && !only.has(def.queue)) continue;
  await ensureQueue(app.boss, def.queue, def.options);
  await syncQueueSettings(app.boss, def.queue, def.options);
  await app.boss.work(def.queue, { batchSize: 1, pollingIntervalSeconds: 2, ...def.workOptions }, async (jobs: Job<unknown>[]) => {
    try { await def.handler(app, jobs as never); }
    catch (err) { app.log.error({ err, queue: def.queue, ids: jobs.map((j) => j.id) }, 'job failed'); throw err; }
  });
  if (def.cron) await app.boss.schedule(def.queue, def.cron.expression, def.cron.data ?? {}, { tz: def.cron.tz ?? 'Asia/Kolkata' });
  app.log.info({ queue: def.queue }, 'worker registered');
}
app.log.info('worker started');
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { app.log.info({ sig }, 'worker shutting down'); await app.close(); process.exit(0); });
}
