import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { contacts, type DbTx } from '@aoe/db';
import { actorOf } from '../lib/audit.js';
import { newId } from '../lib/ids.js';
import { pgArray } from '../lib/sql.js';
import type { BulkJobParams } from '../modules/bulk/service.js';
import { recordActivities, type ActivityInput } from '../modules/contacts/activities.js';
import { attributesExpr, columnsAsRow, planCustomFields } from '../modules/contacts/custom-values.js';
import { emitBulkEvent } from '../modules/contacts/events.js';
import type { FieldResolver } from '../modules/custom-fields/registry.js';
import { ensureTags } from '../modules/tags/service.js';
import type { TagRef } from '../modules/tags/schemas.js';

/** One chunk of a bulk operation, applied inside its own transaction. Returns the number of contacts actually changed. */
export interface BulkOp { apply(tx: DbTx, ids: string[], withActivities: boolean): Promise<number> }

const distinct = (ids: string[]) => [...new Set(ids)];

async function tagOp(app: FastifyInstance, p: BulkJobParams): Promise<BulkOp> {
  const refs = await ensureTags(app.db, p.tags ?? []);
  const byId = new Map(refs.map(t => [t.id, t]));
  const tagIds = pgArray(refs.map(t => t.id), 'uuid');
  const a = actorOf(p.actor);
  const remove = p.mode === 'remove';
  return {
    async apply(tx, ids, withActivities) {
      const r = remove
        ? await tx.execute(sql`delete from contact_tags where contact_id = any(${pgArray(ids, 'uuid')}) and tag_id = any(${tagIds}) returning contact_id, tag_id`)
        : await tx.execute(sql`insert into contact_tags (contact_id, tag_id, applied_by_actor, applied_by_id)
            select c, t, ${a.actorType}, ${a.actorId} from unnest(${pgArray(ids, 'uuid')}) c cross join unnest(${tagIds}) t
            on conflict do nothing returning contact_id, tag_id`);
      const rows = r.rows as { contact_id: string; tag_id: string }[];
      if (!rows.length) return 0;
      const tag = (id: string): TagRef => byId.get(id)!;
      if (withActivities) await recordActivities(tx, { auth: p.actor }, rows.map((x): ActivityInput => ({
        contactId: x.contact_id, type: remove ? 'tag_removed' : 'tag_added', title: `Tag ${remove ? 'removed' : 'added'}: ${tag(x.tag_id).name}`, data: { tagId: x.tag_id, name: tag(x.tag_id).name, bulk: true },
      })));
      const contactIds = distinct(rows.map(x => x.contact_id));
      await emitBulkEvent(app, tx, remove ? 'contact.tag_removed' : 'contact.tag_applied', contactIds, { tags: refs.map(t => ({ tagId: t.id, name: t.name })) }, p.actor);
      return contactIds.length;
    },
  };
}

function lifecycleOp(app: FastifyInstance, p: BulkJobParams): BulkOp {
  const after = p.lifecycle!;
  return {
    async apply(tx, ids, withActivities) {
      const r = await tx.execute(sql`update contacts c set lifecycle = ${after}::contact_lifecycle
        from (select id, lifecycle from contacts where id = any(${pgArray(ids, 'uuid')})) o
        where c.id = o.id and o.lifecycle <> ${after}::contact_lifecycle returning c.id, o.lifecycle as before`);
      const rows = r.rows as { id: string; before: string }[];
      if (!rows.length) return 0;
      if (withActivities) await recordActivities(tx, { auth: p.actor }, rows.map((x): ActivityInput => ({ contactId: x.id, type: 'lifecycle_changed', title: `Lifecycle: ${x.before} → ${after}`, data: { before: x.before, after, bulk: true } })));
      await emitBulkEvent(app, tx, 'contact.lifecycle_changed', rows.map(x => x.id), { after }, p.actor);
      return rows.length;
    },
  };
}

function deleteOp(app: FastifyInstance, p: BulkJobParams): BulkOp {
  return {
    async apply(tx, ids) {
      const rows = await tx.update(contacts).set({ deletedAt: new Date() }).where(sql`${contacts.id} = any(${pgArray(ids, 'uuid')}) and ${contacts.deletedAt} is null`).returning({ id: contacts.id });
      await emitBulkEvent(app, tx, 'contact.deleted', rows.map(x => x.id), {}, p.actor);
      return rows.length;
    },
  };
}

/** One suppression row per identity (phone rows, then email rows) so partial unique indexes never collide; then the contact cache. */
function suppressOp(app: FastifyInstance, p: BulkJobParams): BulkOp {
  const a = actorOf(p.actor);
  const reason = p.reason ?? null;
  const snapshot = sql`jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'phone', c.phone_e164, 'lifecycle', c.lifecycle)`;
  return {
    async apply(tx, ids, withActivities) {
      const idArr = pgArray(ids, 'uuid');
      const fresh = () => pgArray(ids.map(() => newId()), 'uuid');
      await tx.execute(sql`insert into suppressions (id, phone_e164, phone_national, email, contact_id, reason, source, snapshot, created_by_actor, created_by_id)
        select u.new_id, c.phone_e164, c.phone_national, null, c.id, ${reason}, 'bulk', ${snapshot}, ${a.actorType}, ${a.actorId}
        from unnest(${idArr}, ${fresh()}) u(id, new_id) join contacts c on c.id = u.id where c.phone_e164 is not null on conflict do nothing`);
      await tx.execute(sql`insert into suppressions (id, phone_e164, phone_national, email, contact_id, reason, source, snapshot, created_by_actor, created_by_id)
        select u.new_id, null, null, c.email, c.id, ${reason}, 'bulk', ${snapshot}, ${a.actorType}, ${a.actorId}
        from unnest(${idArr}, ${fresh()}) u(id, new_id) join contacts c on c.id = u.id where c.email is not null on conflict do nothing`);
      const rows = await tx.update(contacts).set({ suppressedAt: new Date() }).where(sql`${contacts.id} = any(${idArr}) and ${contacts.suppressedAt} is null`).returning({ id: contacts.id });
      if (!rows.length) return 0;
      if (withActivities) await recordActivities(tx, { auth: p.actor }, rows.map((x): ActivityInput => ({ contactId: x.id, type: 'suppressed', title: 'Added to suppression list', description: reason, data: { bulk: true } })));
      await emitBulkEvent(app, tx, 'contact.suppressed', rows.map(x => x.id), { reason }, p.actor);
      return rows.length;
    },
  };
}

/** Reuses the contacts service's custom-field marshalling: promoted keys become column sets, the rest a jsonb merge/remove. */
async function editOp(app: FastifyInstance, p: BulkJobParams, resolver: FieldResolver): Promise<BulkOp> {
  const set = p.set!;
  const cf = set.customFields && Object.keys(set.customFields).length ? await planCustomFields(set.customFields, resolver) : null;
  const attrs = cf ? attributesExpr(cf) : undefined;
  const values = {
    ...(set.lifecycle !== undefined ? { lifecycle: set.lifecycle } : {}),
    ...(set.name !== undefined ? { name: set.name } : {}),
    ...(set.ownerId !== undefined ? { ownerId: set.ownerId } : {}),
    ...columnsAsRow(cf?.columns), ...(attrs ? { attributes: attrs } : {}),
  };
  const fields = [...Object.keys(set).filter(k => k !== 'customFields'), ...Object.keys(set.customFields ?? {}).map(k => `cf.${k}`)];
  return {
    async apply(tx, ids, withActivities) {
      const rows = await tx.update(contacts).set(values).where(sql`${contacts.id} = any(${pgArray(ids, 'uuid')})`).returning({ id: contacts.id });
      if (!rows.length) return 0;
      if (withActivities) await recordActivities(tx, { auth: p.actor }, rows.map((x): ActivityInput => ({ contactId: x.id, type: 'field_changed', title: `Bulk edit: ${fields.join(', ')}`, data: { fields, set, bulk: true } })));
      await emitBulkEvent(app, tx, 'contact.updated', rows.map(x => x.id), { set }, p.actor);
      if (set.lifecycle) await emitBulkEvent(app, tx, 'contact.lifecycle_changed', rows.map(x => x.id), { after: set.lifecycle }, p.actor);
      return rows.length;
    },
  };
}

export async function prepareBulkOp(app: FastifyInstance, p: BulkJobParams, resolver: FieldResolver): Promise<BulkOp> {
  switch (p.op) {
    case 'tag': return tagOp(app, p);
    case 'lifecycle': return lifecycleOp(app, p);
    case 'delete': return deleteOp(app, p);
    case 'suppress': return suppressOp(app, p);
    case 'edit': return editOp(app, p, resolver);
  }
}
