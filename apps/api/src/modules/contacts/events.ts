import type { FastifyInstance } from 'fastify';
import type { Db, DbTx } from '@aoe/db';
import { emitEvent } from '../../lib/events.js';
import type { AuthContext } from '../../plugins/auth.js';
import type { ActivityInput } from './activities.js';
import type { ContactRow } from './dto.js';

/** The contact summary every `contact.*` webhook carries as `data`. */
export const contactSummary = (r: Pick<ContactRow, 'id' | 'lifecycle' | 'name' | 'email' | 'phoneE164' | 'whatsappE164'>) =>
  ({ id: r.id, lifecycle: r.lifecycle, name: r.name, email: r.email, phone: r.phoneE164, whatsapp: r.whatsappE164 ?? r.phoneE164 });

type TagData = { tagId: string; name: string };

/** Folds `tag_added` / `tag_removed` activities into one `contact.tag_applied` / `contact.tag_removed` event each. */
export async function emitTagEvents(app: FastifyInstance, db: Db | DbTx, contactId: string, acts: ActivityInput[], actor: AuthContext | null) {
  const added = acts.filter(a => a.type === 'tag_added').map(a => a.data as TagData);
  const removed = acts.filter(a => a.type === 'tag_removed').map(a => a.data as TagData);
  if (added.length) await emitEvent(app, db, { type: 'contact.tag_applied', aggregateType: 'contact', aggregateId: contactId, payload: { contactId, tags: added }, actor });
  if (removed.length) await emitEvent(app, db, { type: 'contact.tag_removed', aggregateType: 'contact', aggregateId: contactId, payload: { contactId, tags: removed }, actor });
}

/** `contact.updated` plus `contact.lifecycle_changed` when the timeline says so. No-op when nothing changed. */
export async function emitUpdateEvents(app: FastifyInstance, db: Db | DbTx, row: ContactRow, acts: ActivityInput[], actor: AuthContext | null) {
  const changes = acts.filter(a => a.type === 'field_changed' || a.type === 'lifecycle_changed');
  if (!changes.length) return;
  await emitEvent(app, db, { type: 'contact.updated', aggregateType: 'contact', aggregateId: row.id, payload: { ...contactSummary(row), changes: changes.map(a => a.data) }, actor });
  const lc = acts.find(a => a.type === 'lifecycle_changed');
  if (lc) await emitEvent(app, db, { type: 'contact.lifecycle_changed', aggregateType: 'contact', aggregateId: row.id, payload: { ...contactSummary(row), ...(lc.data as { before: string; after: string }) }, actor });
}

/** Bulk jobs emit one event per chunk with `contactIds[]` rather than one per row. */
export async function emitBulkEvent(app: FastifyInstance, db: Db | DbTx, type: 'contact.tag_applied' | 'contact.tag_removed' | 'contact.updated' | 'contact.lifecycle_changed' | 'contact.suppressed' | 'contact.deleted' | 'contact.created',
  contactIds: string[], extra: Record<string, unknown>, actor: AuthContext | null) {
  if (!contactIds.length) return;
  await emitEvent(app, db, { type, aggregateType: 'contact', payload: { contactIds, count: contactIds.length, ...extra }, actor });
}
