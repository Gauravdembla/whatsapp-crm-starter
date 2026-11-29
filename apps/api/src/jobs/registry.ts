import type { FastifyInstance } from 'fastify';
import type { Job, WorkOptions } from 'pg-boss';
import type { QueueName, QueueCreateOptions } from '../plugins/boss.js';

export interface JobHandlerDef<T = unknown> {
  queue: QueueName;
  /** createQueue options (retryLimit, retryBackoff, expireInSeconds, policy, …). */
  options?: QueueCreateOptions;
  /** work options (batchSize, pollingIntervalSeconds, …). */
  workOptions?: WorkOptions;
  handler: (app: FastifyInstance, jobs: Job<T>[]) => Promise<void>;
  /** Cron schedule (registered on worker boot). */
  cron?: { expression: string; data?: T; tz?: string };
}

const handlers: JobHandlerDef<never>[] = [];
export function registerJob<T>(def: JobHandlerDef<T>) { handlers.push(def as unknown as JobHandlerDef<never>); }
export function allJobs(): readonly JobHandlerDef<never>[] { return handlers; }
