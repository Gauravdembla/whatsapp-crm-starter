import { and, eq, inArray, sql } from 'drizzle-orm';
import { campaigns } from '@aoe/db';
import type { FastifyInstance } from 'fastify';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { MESSAGING_QUEUE_OPTIONS, campaignKey, sendJob } from '../lib/messaging-queues.js';
import { runCsvExport } from '../modules/campaigns/export.js';

/** queued|scheduled → running, then hands off to campaign.materialize. */
export async function startCampaign(app: FastifyInstance, campaignId: string): Promise<boolean> {
  const [c] = await app.db.update(campaigns).set({ status: 'running', startedAt: sql`coalesce(${campaigns.startedAt}, now())`, scheduleJobId: null })
    .where(and(eq(campaigns.id, campaignId), inArray(campaigns.status, ['queued', 'scheduled']))).returning({ id: campaigns.id });
  if (!c) { app.log.info({ campaignId }, 'campaign.start: nothing to start'); return false; }
  await sendJob(app, QUEUES.campaignMaterialize, { campaignId }, { singletonKey: campaignKey(campaignId) });
  return true;
}

/** running → completed once no recipient is queued or sending. */
export async function finalizeCampaign(app: FastifyInstance, campaignId: string): Promise<boolean> {
  const r = await app.db.execute(sql`
    update campaigns c set status = 'completed', completed_at = now()
    where c.id = ${campaignId} and c.status = 'running'
      and not exists (select 1 from campaign_stats s where s.campaign_id = c.id and (s.queued > 0 or s.sending > 0))
    returning c.id`);
  return r.rows.length > 0;
}

registerJob<{ campaignId: string }>({
  queue: QUEUES.campaignStart, options: MESSAGING_QUEUE_OPTIONS[QUEUES.campaignStart],
  async handler(app, jobs) { for (const j of jobs) await startCampaign(app, j.data.campaignId); },
});

registerJob<{ campaignId: string }>({
  queue: QUEUES.campaignFinalize, options: MESSAGING_QUEUE_OPTIONS[QUEUES.campaignFinalize],
  async handler(app, jobs) { for (const j of jobs) await finalizeCampaign(app, j.data.campaignId); },
});

registerJob<{ exportId: string }>({
  queue: QUEUES.campaignExportCsv, options: MESSAGING_QUEUE_OPTIONS[QUEUES.campaignExportCsv],
  async handler(app, jobs) { for (const j of jobs) await runCsvExport(app, j.data.exportId); },
});
