import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { campaigns } from '@aoe/db';
import { QUEUES } from '../../plugins/boss.js';
import { campaignKey, sendJob } from '../../lib/messaging-queues.js';

type Armable = Pick<typeof campaigns.$inferSelect, 'id' | 'connectionId' | 'headerParam' | 'scheduleJobId'>;

/** Cancels a previously armed campaign.start job (no-op when it already ran). */
export async function disarmCampaign(app: FastifyInstance, c: Pick<Armable, 'scheduleJobId'>) {
  if (c.scheduleJobId) await app.boss.cancel(QUEUES.campaignStart, c.scheduleJobId).catch(() => {});
}

/** Arms campaign.start (deduplicated per campaign by singletonKey/stately policy) and pre-uploads header media. */
export async function armCampaign(app: FastifyInstance, c: Armable, startAfter: Date | null): Promise<string | null> {
  await disarmCampaign(app, c);
  const jobId = await sendJob(app, QUEUES.campaignStart, { campaignId: c.id }, { singletonKey: campaignKey(c.id), ...(startAfter ? { startAfter } : {}) });
  await app.db.update(campaigns).set({ scheduleJobId: jobId ?? c.scheduleJobId }).where(eq(campaigns.id, c.id));
  const h = c.headerParam as { kind?: string; link?: string } | null;
  if (h?.link && h.kind !== 'text') await sendJob(app, QUEUES.mediaEnsure, { connectionId: c.connectionId, url: h.link }, { singletonKey: `media:${c.connectionId}:${h.link}` });
  return jobId;
}
