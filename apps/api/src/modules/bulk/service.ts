import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ContactLifecycle } from '@aoe/shared';
import { forbidden } from '../../lib/errors.js';
import { enqueueTrackedJob } from '../../lib/jobs.js';
import { QUEUES } from '../../plugins/boss.js';
import type { AuthContext } from '../../plugins/auth.js';
import { countContacts } from '../contacts/counts.js';
import { planCustomFields } from '../contacts/custom-values.js';
import { resolveTarget, type BulkTarget } from '../contacts/service.js';
import { customFieldRegistry } from '../custom-fields/registry.js';
import type { BulkEditInput, BulkOpName, BulkTargetInput } from './schemas.js';

/** `where`-targeted deletes above this size need an admin. */
export const LARGE_DELETE = 100_000;

export interface BulkJobArgs {
  tags?: string[];
  mode?: 'add' | 'remove';
  set?: BulkEditInput['set'];
  lifecycle?: ContactLifecycle;
  reason?: string | null;
}
/** What the `contacts.bulk_op` job receives (plus `jobId`, added by `enqueueTrackedJob`). */
export interface BulkJobParams extends BulkJobArgs, Record<string, unknown> {
  op: BulkOpName;
  target: BulkTarget;
  actor: AuthContext | null;
}

export function bulkService(app: FastifyInstance) {
  const registry = customFieldRegistry(app);
  const isAdmin = (req: FastifyRequest) => req.auth?.kind === 'user' && req.auth.role === 'admin';

  /** Validates the target (and edit payload) up front so the caller gets a 400 now rather than a failed job later. */
  async function enqueue(op: BulkOpName, target: BulkTargetInput, args: BulkJobArgs, req: FastifyRequest) {
    const resolver = await registry.load();
    const predicate = resolveTarget(target, resolver);
    const estimatedTotal = 'ids' in target ? target.ids.length : (await countContacts(app.db, { mode: 'estimate', where: predicate })).count;
    if (op === 'delete' && 'where' in target && (estimatedTotal ?? 0) > LARGE_DELETE && !isAdmin(req)) {
      throw forbidden(`Deleting more than ${LARGE_DELETE.toLocaleString('en-IN')} contacts by filter requires an admin`);
    }
    if (op === 'edit' && args.set?.customFields) await planCustomFields(args.set.customFields, resolver);
    const params: BulkJobParams = { op, target, actor: req.auth, ...args };
    const jobId = await enqueueTrackedJob(app, QUEUES.contactsBulkOp, params, { createdBy: req.auth?.kind === 'user' ? req.auth.id : null, total: estimatedTotal });
    return { jobId, estimatedTotal };
  }

  return { enqueue };
}
