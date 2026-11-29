import { eq } from 'drizzle-orm';
import { webhookInbox } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS } from '../lib/messaging-queues.js';
import { processInboxRow } from '../modules/meta-webhooks/process.js';

registerJob<{ inboxId: number }>({
  queue: QUEUES.webhookInboxProcess, options: MESSAGING_QUEUE_OPTIONS[QUEUES.webhookInboxProcess],
  workOptions: { batchSize: 50, pollingIntervalSeconds: 1, burstWhenBatchFull: true },
  async handler(app, jobs) {
    const failures: Error[] = [];
    for (const j of jobs) {
      try { await processInboxRow(app, j.data.inboxId); }
      catch (err) { failures.push(err as Error); app.log.error({ err, inboxId: j.data.inboxId }, 'webhook.inbox.process failed'); }
    }
    if (failures.length) throw new Error(`${failures.length}/${jobs.length} inbox rows failed: ${failures[0]!.message}`);
  },
});

/** Mirrors validated payloads to the legacy reports service while both systems run side by side. */
registerJob<{ inboxId: number }>({
  queue: QUEUES.webhookForwardLegacy, options: MESSAGING_QUEUE_OPTIONS[QUEUES.webhookForwardLegacy],
  workOptions: { batchSize: 20, pollingIntervalSeconds: 2 },
  async handler(app, jobs) {
    const url = app.config.LEGACY_WEBHOOK_FORWARD_URL;
    if (!url) return;
    for (const j of jobs) {
      const [row] = await app.db.select({ payload: webhookInbox.payload }).from(webhookInbox).where(eq(webhookInbox.id, j.data.inboxId)).limit(1);
      if (!row) continue;
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(row.payload), signal: AbortSignal.timeout(15_000) });
      if (!res.ok && res.status !== 404) throw new Error(`legacy forward failed: HTTP ${res.status}`);
    }
  },
});
