import { activities, type Db, type DbTx } from '@aoe/db';
import type { ActivityType } from '@aoe/shared';
import { actorOf, type ActorSource } from '../../lib/audit.js';

export interface ActivityInput {
  contactId: string; type: ActivityType; title: string; description?: string | null; data?: Record<string, unknown> | null; occurredAt?: Date;
}

/** Writes timeline rows for one or many contacts in a single insert. No-op for an empty list. */
export async function recordActivities(db: Db | DbTx, req: ActorSource | null, items: ActivityInput[]) {
  if (!items.length) return;
  const actor = actorOf(req?.auth ?? null);
  await db.insert(activities).values(items.map(i => ({
    contactId: i.contactId, type: i.type, title: i.title, description: i.description ?? null, data: i.data ?? null,
    actorType: actor.actorType, actorId: actor.actorId, ...(i.occurredAt ? { occurredAt: i.occurredAt } : {}),
  })));
}
