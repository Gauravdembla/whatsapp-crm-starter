import type { FastifyInstance } from 'fastify';
import { and, eq, isNotNull, lt } from 'drizzle-orm';
import { webinars } from '@aoe/db';
import { registerJob } from './registry.js';
import { QUEUES } from '../plugins/boss.js';
import { webinarService } from '../modules/webinars/service.js';

export interface TransitionJobData { webinarId?: string; sweep?: boolean }

/** Scheduled transition for one current webinar; stale jobs (webinar edited since) are no-ops. */
export async function runTransition(app: FastifyInstance, webinarId: string): Promise<boolean> {
  const svc = webinarService(app);
  const [w] = await app.db.select().from(webinars).where(eq(webinars.id, webinarId)).limit(1);
  if (!w || w.role !== 'current' || !w.successorId) { app.log.info({ webinarId }, 'transition skipped: not current or no successor'); return false; }
  if (w.transitionAt && w.transitionAt.getTime() > Date.now() + 1000) { app.log.info({ webinarId }, 'transition skipped: not due'); return false; }
  const out = await svc.performTransition({ currentId: w.id, successorId: w.successorId, actor: null, reason: 'scheduled' });
  if (!out) app.log.warn({ webinarId, successorId: w.successorId }, 'transition skipped: successor not future');
  return out !== null;
}

const PENDING = new Set(['created', 'retry', 'active']);

/** Safety net: transitions overdue current webinars whose job is missing or no longer pending. */
export async function sweepTransitions(app: FastifyInstance): Promise<number> {
  const due = await app.db.select({ id: webinars.id, transitionJobId: webinars.transitionJobId }).from(webinars)
    .where(and(eq(webinars.role, 'current'), isNotNull(webinars.successorId), lt(webinars.transitionAt, new Date())));
  let n = 0;
  for (const w of due) {
    if (w.transitionJobId) {
      const job = await app.boss.getJobById(QUEUES.webinarTransition, w.transitionJobId).catch(() => null);
      if (job && PENDING.has(job.state)) continue;
    }
    if (await runTransition(app, w.id)) n += 1;
  }
  if (n) app.log.info({ n }, 'transition sweep promoted webinars');
  return n;
}

registerJob<TransitionJobData>({
  queue: QUEUES.webinarTransition,
  options: { policy: 'stately', retryLimit: 3, retryDelay: 30 },
  cron: { expression: '*/5 * * * *', data: { sweep: true } },
  async handler(app, jobs) {
    for (const j of jobs) {
      if (j.data.webinarId) await runTransition(app, j.data.webinarId);
      else if (j.data.sweep) await sweepTransitions(app);
    }
  },
});
