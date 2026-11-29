import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS, enqueueFinalize, enqueuePump } from '../lib/messaging-queues.js';
import { armCampaign } from '../modules/campaigns/arm.js';

export interface ReconcileResult { started: number; pumped: number; reclaimed: number; unpaused: number; finalized: number }

/**
 * Self-healing pass (cron every minute; the first run after a worker boot re-arms everything):
 * due scheduled campaigns → start; running campaigns with queued rows → pump; `sending` rows older than 3 min without a
 * wamid → queued (≥3 attempts → failed `unknown_after_crash`); auto-paused connections whose window passed → active;
 * running campaigns with nothing left → finalize.
 */
export async function reconcile(app: FastifyInstance): Promise<ReconcileResult> {
  const out: ReconcileResult = { started: 0, pumped: 0, reclaimed: 0, unpaused: 0, finalized: 0 };

  const due = await app.db.execute(sql`select id, connection_id, header_param, schedule_job_id from campaigns
    where status in ('scheduled', 'queued') and coalesce(scheduled_at, updated_at) <= now() - interval '30 seconds'`);
  for (const r of due.rows as { id: string; connection_id: string; header_param: Record<string, unknown> | null; schedule_job_id: string | null }[]) {
    if (await armCampaign(app, { id: r.id, connectionId: r.connection_id, headerParam: r.header_param, scheduleJobId: r.schedule_job_id }, null)) out.started++;
  }

  const reclaimed = await app.db.execute(sql`
    update campaign_recipients set
      status = case when attempts >= 3 then 'failed' else 'queued' end::recipient_status,
      claimed_at = null,
      error_title = case when attempts >= 3 then 'unknown_after_crash' else error_title end,
      error_detail = case when attempts >= 3 then 'Worker lost the send outcome after repeated attempts' else error_detail end,
      failed_at = case when attempts >= 3 then now() else failed_at end
    where status = 'sending' and claimed_at < now() - interval '3 minutes' and wamid is null returning id`);
  out.reclaimed = reclaimed.rows.length;

  const unpaused = await app.db.execute(sql`update whatsapp_connections set status = 'active', paused_until = null
    where status = 'paused' and paused_until is not null and paused_until <= now() and deleted_at is null returning id`);
  out.unpaused = unpaused.rows.length;

  const conns = await app.db.execute(sql`select distinct cp.connection_id from campaigns cp
    where cp.status = 'running' and exists (select 1 from campaign_recipients r where r.campaign_id = cp.id and r.status = 'queued')`);
  for (const r of conns.rows as { connection_id: string }[]) { if (await enqueuePump(app, r.connection_id)) out.pumped++; }

  const idle = await app.db.execute(sql`select c.id from campaigns c join campaign_stats s on s.campaign_id = c.id
    where c.status = 'running' and s.queued = 0 and s.sending = 0 and c.started_at < now() - interval '1 minute'`);
  for (const r of idle.rows as { id: string }[]) { if (await enqueueFinalize(app, r.id)) out.finalized++; }
  return out;
}

registerJob({
  queue: QUEUES.campaignReconcile, options: MESSAGING_QUEUE_OPTIONS[QUEUES.campaignReconcile],
  cron: { expression: '* * * * *' },
  async handler(app) {
    const r = await reconcile(app);
    if (Object.values(r).some((n) => n > 0)) app.log.info(r, 'campaign.reconcile');
  },
});
