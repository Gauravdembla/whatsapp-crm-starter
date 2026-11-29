import { and, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contactMessageStats, contactTags, contacts, type DbTx } from '@aoe/db';
import { normalisePhone, toEmail } from '@aoe/normaliser';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { pgArray } from '../../lib/sql.js';
import { customFieldRegistry, type FieldResolver } from '../custom-fields/registry.js';
import { customFieldsService } from '../custom-fields/service.js';
import { ensureTags } from '../tags/service.js';
import type { TagRef } from '../tags/schemas.js';
import { suppressionsService } from '../suppressions/service.js';
import { recordActivities, type ActivityInput } from './activities.js';
import { attributesExpr, columnsAsRow, diffCustomFields, planCustomFields, type CustomFieldPatch, type UnknownKeyHandler } from './custom-values.js';
import { pickFields, tagsFor, toContactDto, type ContactRow } from './dto.js';
import { contactSummary, emitTagEvents, emitUpdateEvents } from './events.js';
import { emitEvent } from '../../lib/events.js';
import { compileFilter } from './filter-compiler.js';
import { alive, iterateTargetIds, listPredicate, resolveTarget, runPage } from './listing.js';
import type { ContactDetailDto, ContactDto, CreateContactInput, ListContactsQuery, PatchContactInput, QueryContactsInput } from './schemas.js';

export { compileFilter, resolveTarget, iterateTargetIds };
export type { BulkTarget } from './listing.js';

interface Identity {
  phoneE164: string | null; phoneNational: string | null; phoneCountry: string | null; phoneIsMobile: boolean | null; phoneRaw: string | null;
  email: string | null; emailRaw: string | null;
}
const UNIQUE_VIOLATION = '23505';

/** Normalises phone/email through @aoe/normaliser; `undefined` means "not provided", `null` means "clear". */
function normaliseIdentity(input: { phone?: string | null; email?: string | null }): Partial<Identity> {
  const out: Partial<Identity> = {};
  if (input.phone !== undefined) {
    if (input.phone === null || input.phone.trim() === '') Object.assign(out, { phoneE164: null, phoneNational: null, phoneCountry: null, phoneIsMobile: null, phoneRaw: null });
    else {
      const p = normalisePhone(input.phone);
      if (!p.ok) throw badRequest(`Invalid phone number (${p.reason})`, { field: 'phone', value: input.phone });
      Object.assign(out, { phoneE164: p.value!.e164, phoneNational: p.value!.national, phoneCountry: p.value!.country, phoneIsMobile: p.value!.isMobile, phoneRaw: p.raw });
    }
  }
  if (input.email !== undefined) {
    if (input.email === null || input.email.trim() === '') Object.assign(out, { email: null, emailRaw: null });
    else {
      const e = toEmail(input.email);
      if (!e) throw badRequest('Invalid email address', { field: 'email', value: input.email });
      Object.assign(out, { email: e, emailRaw: input.email });
    }
  }
  return out;
}

function normaliseWhatsapp(raw: string | null | undefined, phoneE164: string | null): { whatsappE164: string | null; whatsappRaw: string | null } | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw.trim() === '') return { whatsappE164: null, whatsappRaw: null };
  const p = normalisePhone(raw);
  if (!p.ok) throw badRequest(`Invalid WhatsApp number (${p.reason})`, { field: 'whatsapp', value: raw });
  return p.value!.e164 === phoneE164 ? { whatsappE164: null, whatsappRaw: null } : { whatsappE164: p.value!.e164, whatsappRaw: raw };
}

const fieldLabel: Record<string, string> = { name: 'Name', email: 'Email', phoneE164: 'Phone', whatsappE164: 'WhatsApp', personalisedAttachment: 'Personalised attachment', ownerId: 'Owner' };

export function contactsService(app: FastifyInstance) {
  const db = app.db;
  const registry = customFieldRegistry(app);
  const cfs = customFieldsService(app);
  const supp = suppressionsService(app);

  const isAdmin = (req: FastifyRequest) => req.auth?.kind === 'user' && req.auth.role === 'admin';
  const dtoOpts = (req: FastifyRequest) => ({ maskSensitive: !isAdmin(req) });

  async function getRow(id: string, includeDeleted = false): Promise<ContactRow> {
    const [r] = await db.select().from(contacts).where(and(eq(contacts.id, id), includeDeleted ? undefined : alive())).limit(1);
    if (!r) throw notFound('Contact');
    return r;
  }

  async function toDetail(row: ContactRow, req: FastifyRequest): Promise<ContactDetailDto> {
    const resolver = await registry.load();
    const [tagMap, [stats]] = await Promise.all([tagsFor(db, [row.id]), db.select().from(contactMessageStats).where(eq(contactMessageStats.contactId, row.id)).limit(1)]);
    return {
      ...toContactDto(row, tagMap.get(row.id) ?? [], resolver, dtoOpts(req)),
      campaignUsage: { count: row.waExportCount, lastAt: row.lastWaExportAt, batchLabel: row.waBatchLabel },
      messageStats: stats ? { ...stats } : null,
    };
  }

  /** Another live contact already owning this phone or email. */
  async function findConflict(phone: string | null | undefined, email: string | null | undefined, exceptId?: string) {
    const keys: SQL[] = [];
    if (phone) keys.push(eq(contacts.phoneE164, phone));
    if (email) keys.push(eq(contacts.email, email));
    if (!keys.length) return null;
    const rows = await db.select({ id: contacts.id, phoneE164: contacts.phoneE164, email: contacts.email }).from(contacts)
      .where(and(alive(), exceptId ? ne(contacts.id, exceptId) : undefined, sql`(${sql.join(keys, sql` or `)})`)).limit(2);
    const byPhone = rows.find(r => phone && r.phoneE164 === phone);
    const byEmail = rows.find(r => email && r.email === email);
    if (!byPhone && !byEmail) return null;
    return { existingId: (byPhone ?? byEmail)!.id, by: byPhone ? 'phone' as const : 'email' as const, emailExistingId: byEmail?.id ?? null };
  }

  async function assertNotSuppressed(phone: string | null | undefined, email: string | null | undefined) {
    if (await supp.isSuppressed({ phone, email })) throw conflict('contact_suppressed', 'This phone or email is on the suppression list', { phone, email });
  }

  const unknownHandler = (create: boolean, req: FastifyRequest): UnknownKeyHandler | undefined =>
    create ? async (label) => { const row = await cfs.create({ label, type: 'string', showInTable: false, isSensitive: false }, req, { reuseExisting: true }); registry.invalidate(); return { ...row, id: row.id }; } : undefined;

  async function planFields(input: Record<string, unknown> | undefined, createUnknown: boolean, req: FastifyRequest): Promise<{ resolver: FieldResolver; patch: CustomFieldPatch | null }> {
    let resolver = await registry.load();
    if (!input || !Object.keys(input).length) return { resolver, patch: null };
    const patch = await planCustomFields(input, resolver, unknownHandler(createUnknown, req));
    if (createUnknown) resolver = await registry.load();
    return { resolver, patch };
  }

  async function applyTags(tx: DbTx, contactId: string, add: string[], remove: string[], req: FastifyRequest): Promise<ActivityInput[]> {
    const acts: ActivityInput[] = [];
    if (add.length) {
      const refs = await ensureTags(tx, add);
      const inserted = await tx.insert(contactTags).values(refs.map(t => ({ contactId, tagId: t.id, ...(req.auth ? { appliedByActor: req.auth.kind, appliedById: req.auth.id } : {}) })))
        .onConflictDoNothing().returning({ tagId: contactTags.tagId });
      const added = new Set(inserted.map(i => i.tagId));
      acts.push(...refs.filter(t => added.has(t.id)).map(t => ({ contactId, type: 'tag_added' as const, title: `Tag added: ${t.name}`, data: { tagId: t.id, name: t.name } })));
    }
    if (remove.length) {
      const removed = await tx.delete(contactTags).where(and(eq(contactTags.contactId, contactId),
        sql`${contactTags.tagId} in (select id from tags where name_normalized = any(${pgArray(remove.map(n => n.trim().toLowerCase()), 'text')}) or id::text = any(${pgArray(remove, 'text')}))`)).returning({ tagId: contactTags.tagId });
      if (removed.length) {
        const names = await tx.query.tags.findMany({ where: (t, { inArray }) => inArray(t.id, removed.map(r => r.tagId)) });
        acts.push(...names.map(t => ({ contactId, type: 'tag_removed' as const, title: `Tag removed: ${t.name}`, data: { tagId: t.id, name: t.name } })));
      }
    }
    return acts;
  }

  /** `allowSuppressed` creates the contact anyway and lets `syncContact` stamp `suppressed_at` (payments must be recorded for suppressed people). */
  async function create(input: CreateContactInput, opts: { upsert: boolean; createUnknownFields: boolean; allowSuppressed?: boolean }, req: FastifyRequest): Promise<{ contact: ContactDetailDto; created: boolean }> {
    const ident = normaliseIdentity({ phone: input.phone ?? null, email: input.email ?? null });
    if (!ident.phoneE164 && !ident.email) throw badRequest('A valid phone or email is required');
    if (!opts.allowSuppressed) await assertNotSuppressed(ident.phoneE164, ident.email);
    const existing = await findConflict(ident.phoneE164, ident.email);
    if (existing) {
      if (!opts.upsert) throw conflict('contact_exists', `A contact with this ${existing.by} already exists`, existing);
      const { phone: _p, email: _e, tags: addTags, ...rest } = input;
      const merged = await patch(existing.existingId, { ...rest, ...(addTags ? { tags: { add: addTags } } : {}) }, { createUnknownFields: opts.createUnknownFields }, req);
      return { contact: merged, created: false };
    }
    const wa = normaliseWhatsapp(input.whatsapp, ident.phoneE164 ?? null);
    const { patch: cf } = await planFields(input.customFields, opts.createUnknownFields, req);
    const id = newId();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(contacts).values({
          id, lifecycle: input.lifecycle ?? 'lead', name: input.name ?? null, personalisedAttachment: input.personalisedAttachment ?? null, ownerId: input.ownerId ?? null,
          ...ident, ...(wa ?? {}), ...columnsAsRow(cf?.columns), attributes: cf?.attributesSet ?? {},
          ...(req.auth ? { createdByActor: req.auth.kind, createdById: req.auth.id } : {}),
        });
        if (opts.allowSuppressed) await supp.syncContact(tx, id);
        const acts = input.tags?.length ? await applyTags(tx, id, input.tags, [], req) : [];
        await recordActivities(tx, req, acts);
        await audit(tx, req, { action: 'contact.create', entityType: 'contact', entityId: id, changes: { after: { phone: ident.phoneE164, email: ident.email, lifecycle: input.lifecycle ?? 'lead' } } });
        const summary = contactSummary({ id, lifecycle: input.lifecycle ?? 'lead', name: input.name ?? null, email: ident.email ?? null, phoneE164: ident.phoneE164 ?? null, whatsappE164: wa?.whatsappE164 ?? null });
        await emitEvent(app, tx, { type: 'contact.created', aggregateType: 'contact', aggregateId: id, payload: { ...summary, tags: input.tags ?? [], customFields: input.customFields ?? {} }, actor: req.auth });
        await emitTagEvents(app, tx, id, acts, req.auth);
      });
    } catch (e) {
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) {
        const again = await findConflict(ident.phoneE164, ident.email);
        throw conflict('contact_exists', 'A contact with this phone or email already exists', again ?? {});
      }
      throw e;
    }
    return { contact: await toDetail(await getRow(id), req), created: true };
  }

  async function patch(id: string, input: PatchContactInput, opts: { createUnknownFields: boolean }, req: FastifyRequest): Promise<ContactDetailDto> {
    const cur = await getRow(id);
    const ident = normaliseIdentity({ phone: input.phone, email: input.email });
    const nextPhone = ident.phoneE164 !== undefined ? ident.phoneE164 : cur.phoneE164;
    const nextEmail = ident.email !== undefined ? ident.email : cur.email;
    if (!nextPhone && !nextEmail) throw badRequest('A contact must keep a phone or an email');
    const phoneChanged = nextPhone !== cur.phoneE164, emailChanged = nextEmail !== cur.email;
    if (phoneChanged || emailChanged) {
      await assertNotSuppressed(phoneChanged ? nextPhone : null, emailChanged ? nextEmail : null);
      const clash = await findConflict(phoneChanged ? nextPhone : null, emailChanged ? nextEmail : null, id);
      if (clash) throw conflict('contact_exists', `Another contact already uses this ${clash.by}`, clash);
    }
    const wa = input.whatsapp !== undefined ? normaliseWhatsapp(input.whatsapp, nextPhone) : (phoneChanged && cur.whatsappE164 === nextPhone ? { whatsappE164: null, whatsappRaw: null } : undefined);
    const { resolver, patch: planned } = await planFields(input.customFields, opts.createUnknownFields, req);
    const cf = planned ? diffCustomFields(cur, planned, resolver) : null;

    const core: Partial<ContactRow> = {
      ...ident, ...(wa ?? {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.lifecycle !== undefined ? { lifecycle: input.lifecycle } : {}),
      ...(input.personalisedAttachment !== undefined ? { personalisedAttachment: input.personalisedAttachment } : {}),
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
    };
    const acts: ActivityInput[] = [];
    for (const k of ['name', 'email', 'phoneE164', 'whatsappE164', 'personalisedAttachment', 'ownerId'] as const) {
      if (core[k] !== undefined && core[k] !== cur[k]) acts.push({ contactId: id, type: 'field_changed', title: `${fieldLabel[k]} changed`, data: { field: k, before: cur[k], after: core[k] } });
    }
    if (input.lifecycle && input.lifecycle !== cur.lifecycle) acts.push({ contactId: id, type: 'lifecycle_changed', title: `Lifecycle: ${cur.lifecycle} → ${input.lifecycle}`, data: { before: cur.lifecycle, after: input.lifecycle } });
    for (const [key, [before, after]] of Object.entries(cf?.changes ?? {})) {
      const def = resolver.byKey(key);
      acts.push({ contactId: id, type: 'field_changed', title: `${def?.label ?? key} changed`, data: { field: `cf.${key}`, before: def?.isSensitive ? '***' : before, after: def?.isSensitive ? '***' : after } });
    }
    const attrs = cf ? attributesExpr(cf) : undefined;
    const set = { ...core, ...columnsAsRow(cf?.columns), ...(attrs ? { attributes: attrs } : {}) };

    try {
      await db.transaction(async (tx) => {
        if (Object.keys(set).length) await tx.update(contacts).set(set).where(eq(contacts.id, id));
        if (input.tags) acts.push(...await applyTags(tx, id, input.tags.add ?? [], input.tags.remove ?? [], req));
        if (phoneChanged || emailChanged) await supp.syncContact(tx, id);
        await recordActivities(tx, req, acts);
        await audit(tx, req, { action: 'contact.update', entityType: 'contact', entityId: id, changes: { changed: acts.map(a => a.data) } });
        await emitUpdateEvents(app, tx, { ...cur, ...core, ...(wa ?? {}) }, acts, req.auth);
        await emitTagEvents(app, tx, id, acts, req.auth);
      });
    } catch (e) {
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) throw conflict('contact_exists', 'Another contact already uses this phone or email', {});
      throw e;
    }
    return toDetail(await getRow(id), req);
  }

  return {
    registry, create, patch,
    get: async (id: string, req: FastifyRequest) => toDetail(await getRow(id, isAdmin(req)), req),

    async lookup(q: { phone?: string; email?: string }, req: FastifyRequest): Promise<ContactDetailDto> {
      const ident = normaliseIdentity({ phone: q.phone ?? null, email: q.email ?? null });
      if (!ident.phoneE164 && !ident.email) throw badRequest('Provide a valid phone or email');
      const hit = await findConflict(ident.phoneE164, ident.email);
      if (!hit) throw notFound('Contact');
      return toDetail(await getRow(hit.existingId), req);
    },

    async remove(id: string, req: FastifyRequest) {
      const cur = await getRow(id);
      await db.transaction(async (tx) => {
        await tx.update(contacts).set({ deletedAt: new Date() }).where(eq(contacts.id, cur.id));
        await audit(tx, req, { action: 'contact.delete', entityType: 'contact', entityId: id, changes: { before: { phone: cur.phoneE164, email: cur.email } } });
        await emitEvent(app, tx, { type: 'contact.deleted', aggregateType: 'contact', aggregateId: id, payload: contactSummary(cur), actor: req.auth });
      });
    },

    async restore(id: string, req: FastifyRequest): Promise<ContactDetailDto> {
      const cur = await getRow(id, true);
      if (!cur.deletedAt) return toDetail(cur, req);
      const clash = await findConflict(cur.phoneE164, cur.email, id);
      if (clash) throw conflict('contact_exists', `Cannot restore: another contact now uses this ${clash.by}`, clash);
      await db.transaction(async (tx) => {
        await tx.update(contacts).set({ deletedAt: null }).where(eq(contacts.id, id));
        await supp.syncContact(tx, id);
        await audit(tx, req, { action: 'contact.restore', entityType: 'contact', entityId: id });
      });
      return toDetail(await getRow(id), req);
    },

    async setTags(id: string, names: string[], mode: 'replace' | 'add', req: FastifyRequest): Promise<TagRef[]> {
      await getRow(id);
      await db.transaction(async (tx) => {
        const acts: ActivityInput[] = [];
        if (mode === 'replace') {
          const keep = new Set((await ensureTags(tx, names)).map(t => t.id));
          const current = await tx.select({ tagId: contactTags.tagId }).from(contactTags).where(eq(contactTags.contactId, id));
          const drop = current.map(c => c.tagId).filter(t => !keep.has(t));
          if (drop.length) acts.push(...await applyTags(tx, id, [], drop, req));
        }
        acts.push(...await applyTags(tx, id, names, [], req));
        await recordActivities(tx, req, acts);
        await audit(tx, req, { action: `contact.tags.${mode}`, entityType: 'contact', entityId: id, changes: { after: names } });
        await emitTagEvents(app, tx, id, acts, req.auth);
      });
      return (await tagsFor(db, [id])).get(id) ?? [];
    },

    async removeTag(id: string, tagId: string, req: FastifyRequest): Promise<TagRef[]> {
      await getRow(id);
      await db.transaction(async (tx) => {
        const acts = await applyTags(tx, id, [], [tagId], req);
        await recordActivities(tx, req, acts);
        if (acts.length) await audit(tx, req, { action: 'contact.tags.remove', entityType: 'contact', entityId: id, changes: { before: [tagId] } });
        await emitTagEvents(app, tx, id, acts, req.auth);
      });
      return (await tagsFor(db, [id])).get(id) ?? [];
    },

    async list(q: ListContactsQuery, req: FastifyRequest) {
      const resolver = await registry.load();
      const { where, isUnfiltered } = listPredicate(q);
      return runPage(db, resolver, { where, sort: q.sort, cursor: q.cursor, limit: q.limit, count: q.count, isUnfiltered, unfilteredLifecycle: q.lifecycle }, dtoOpts(req));
    },

    async query(body: QueryContactsInput, req: FastifyRequest) {
      const resolver = await registry.load();
      const compiled = body.where ? compileFilter(body.where, resolver) : null;
      const page = await runPage(db, resolver, { where: compiled?.where, sort: body.sort, cursor: body.cursor, limit: body.limit, count: body.count, fields: body.fields, isUnfiltered: !compiled }, dtoOpts(req));
      return { ...page, data: page.data.map(d => pickFields(d, body.fields)) };
    },

    toDto: (row: ContactRow, tagList: TagRef[], req: FastifyRequest): ContactDto => toContactDto(row, tagList, registry, dtoOpts(req)),
  };
}
