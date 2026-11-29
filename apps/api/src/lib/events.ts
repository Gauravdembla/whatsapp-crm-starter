import type { FastifyInstance } from 'fastify';
import { domainEvents, type Db, type DbTx } from '@aoe/db';
import type { WebhookEvent } from '@aoe/shared';
import type { AuthContext } from '../plugins/auth.js';
import { actorOf } from './audit.js';
import { newId } from './ids.js';
import { sendJob, txDatabase } from './queue.js';
import { QUEUES } from '../plugins/boss.js';

export interface EmitEventInput {
  type: WebhookEvent;
  aggregateType?: string;
  aggregateId?: string;
  payload: Record<string, unknown>;
  actor?: AuthContext | null;
}

const isTx = (db: Db | DbTx): db is DbTx => typeof (db as { rollback?: unknown }).rollback === 'function';

/**
 * Domain-event outbox: inserts `domain_events` and enqueues `events.fanout`.
 * Given a transaction, the enqueue runs inside it (pg-boss `db` option) so the job
 * becomes visible only if the transaction commits. Returns the event id.
 */
export async function emitEvent(app: FastifyInstance, db: Db | DbTx, input: EmitEventInput): Promise<string> {
  const eventId = newId();
  const a = actorOf(input.actor ?? null);
  await db.insert(domainEvents).values({
    eventId, type: input.type, aggregateType: input.aggregateType ?? null, aggregateId: input.aggregateId ?? null,
    payload: input.payload, actorType: a.actorType, actorId: a.actorId,
  });
  await sendJob(app, QUEUES.eventsFanout, { eventId }, {
    retryLimit: 5, retryDelay: 3, retryBackoff: true,
    ...(isTx(db) ? { db: txDatabase(db) } : {}),
  });
  return eventId;
}
