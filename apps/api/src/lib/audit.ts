import { auditLog, type DbTx, type Db } from '@aoe/db';
import type { AuthContext } from '../plugins/auth.js';

export interface AuditEntry {
  action: string; entityType?: string; entityId?: string; changes?: Record<string, unknown>; jobId?: string;
}

/** Who is acting: a `FastifyRequest`, or `{ auth }` reconstructed from job params when there is no request. */
export interface ActorSource { auth: AuthContext | null; id?: string; ip?: string }

export function actorOf(auth: AuthContext | null) {
  if (!auth) return { actorType: 'system' as const, actorId: null, actorLabel: null };
  if (auth.kind === 'user') return { actorType: 'user' as const, actorId: auth.id, actorLabel: auth.email };
  return { actorType: 'api_key' as const, actorId: auth.id, actorLabel: auth.name };
}

export async function audit(db: Db | DbTx, req: ActorSource | null, e: AuditEntry) {
  const a = actorOf(req?.auth ?? null);
  await db.insert(auditLog).values({
    ...a, action: e.action, entityType: e.entityType ?? null, entityId: e.entityId ?? null,
    changes: e.changes ?? null, requestId: req?.id ?? null, ip: req?.ip ?? null, jobId: e.jobId ?? null,
  });
}
