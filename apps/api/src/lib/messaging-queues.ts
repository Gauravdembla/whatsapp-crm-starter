import type { FastifyInstance } from 'fastify';
import type { SendOptions } from 'pg-boss';
import { QUEUES, ensureQueue, type QueueCreateOptions, type QueueName } from '../plugins/boss.js';

/** Queue options shared by the worker registration and API-side enqueues, so the policy is right whoever creates the queue first. */
export const MESSAGING_QUEUE_OPTIONS: Partial<Record<QueueName, QueueCreateOptions>> = {
  [QUEUES.campaignStart]: { policy: 'stately', retryLimit: 3, retryDelay: 10, expireInSeconds: 120 },
  [QUEUES.campaignMaterialize]: { policy: 'stately', retryLimit: 3, retryDelay: 15, expireInSeconds: 1800 },
  [QUEUES.connectionPump]: { policy: 'stately', retryLimit: 2, retryDelay: 5, expireInSeconds: 180 },
  [QUEUES.campaignFinalize]: { policy: 'stately', retryLimit: 3, retryDelay: 5, expireInSeconds: 60 },
  [QUEUES.campaignReconcile]: { policy: 'singleton', retryLimit: 0, expireInSeconds: 55 },
  [QUEUES.mediaEnsure]: { policy: 'stately', retryLimit: 3, retryDelay: 30, expireInSeconds: 300 },
  [QUEUES.webhookInboxProcess]: { retryLimit: 5, retryBackoff: true, retryDelay: 5, expireInSeconds: 120 },
  [QUEUES.webhookForwardLegacy]: { retryLimit: 5, retryBackoff: true, retryDelay: 10, expireInSeconds: 60 },
  [QUEUES.batchReserve]: { policy: 'stately', retryLimit: 2, retryDelay: 15, expireInSeconds: 1800 },
  [QUEUES.batchExport]: { policy: 'stately', retryLimit: 2, retryDelay: 30, expireInSeconds: 900 },
  [QUEUES.campaignExportCsv]: { retryLimit: 2, retryDelay: 30, expireInSeconds: 900 },
};

/** Enqueue with the queue's canonical options; returns the pg-boss job id (null when de-duplicated by policy/singletonKey). */
export async function sendJob(app: FastifyInstance, queue: QueueName, data: Record<string, unknown>, opts: SendOptions = {}): Promise<string | null> {
  await ensureQueue(app.boss, queue, MESSAGING_QUEUE_OPTIONS[queue] ?? {});
  return app.boss.send(queue, data, opts);
}

export const pumpKey = (connectionId: string) => `conn:${connectionId}`;
export const campaignKey = (campaignId: string) => `campaign:${campaignId}`;

export const enqueuePump = (app: FastifyInstance, connectionId: string, startAfterSeconds = 0) =>
  sendJob(app, QUEUES.connectionPump, { connectionId }, { singletonKey: pumpKey(connectionId), ...(startAfterSeconds ? { startAfter: startAfterSeconds } : {}) });
export const enqueueFinalize = (app: FastifyInstance, campaignId: string) =>
  sendJob(app, QUEUES.campaignFinalize, { campaignId }, { singletonKey: campaignKey(campaignId) });
