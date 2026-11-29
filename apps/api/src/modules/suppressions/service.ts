import { and, desc, eq, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contacts, suppressions, type Db, type DbTx } from '@aoe/db';
import { normalisePhone, toEmail, toLegacyDigits } from '@aoe/normaliser';
import { newId } from '../../lib/ids.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { pgArray } from '../../lib/sql.js';
import { recordActivities } from '../contacts/activities.js';
import { emitBulkEvent } from '../contacts/events.js';
import type { SuppressionDto } from './schemas.js';

type Row = typeof suppressions.$inferSelect;
export interface SuppressionKeys { phone: string | null; phoneNational: string | null; email: string | null }
type Snapshot = { id: string; name: string | null; email: string | null; phone: string | null; lifecycle: string | null };

/** Normalises raw phone/email into the keys suppressions are matched on. Returns null when neither is usable. */
export function suppressionKeys(input: { phone?: string | null; email?: string | null }): SuppressionKeys | null {
  const p = input.phone ? normalisePhone(input.phone) : null;
  const email = input.email ? toEmail(input.email) : null;
  const phone = p?.ok ? p.value!.e164 : null;
  if (!phone && !email) return null;
  return { phone, phoneNational: p?.ok ? p.value!.national : null, email };
}

const keyMatch = (k: SuppressionKeys): SQL => or(
  k.phone ? eq(suppressions.phoneE164, k.phone) : undefined,
  k.email ? eq(suppressions.email, k.email) : undefined,
)!;
const contactMatch = (k: SuppressionKeys): SQL => or(
  k.phone ? eq(contacts.phoneE164, k.phone) : undefined,
  k.email ? eq(contacts.email, k.email) : undefined,
)!;

const toDto = (r: Row, live: Snapshot | null): SuppressionDto => ({
  id: r.id, phone: r.phoneE164, phoneLegacy: r.phoneE164 ? toLegacyDigits(r.phoneE164) : null, email: r.email, reason: r.reason, source: r.source,
  contactId: r.contactId, contact: live ?? (r.snapshot as Snapshot | null), createdAt: r.createdAt,
});

export function suppressionsService(app: FastifyInstance) {
  const db = app.db;

  async function findMatches(exec: Db | DbTx, k: SuppressionKeys): Promise<Row[]> {
    return exec.select().from(suppressions).where(keyMatch(k));
  }

  /** Marks every live contact matching the keys as suppressed and writes the timeline entry. Returns the matched contacts. */
  async function suppressContacts(tx: DbTx, k: SuppressionKeys, req: FastifyRequest | null, reason: string | null): Promise<Snapshot[]> {
    const matched = await tx.select({ id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phoneE164, lifecycle: contacts.lifecycle, suppressedAt: contacts.suppressedAt })
      .from(contacts).where(and(isNull(contacts.deletedAt), contactMatch(k)));
    const fresh = matched.filter(m => !m.suppressedAt);
    if (fresh.length) {
      await tx.update(contacts).set({ suppressedAt: new Date() }).where(sql`${contacts.id} = any(${pgArray(fresh.map(m => m.id), 'uuid')})`);
      await recordActivities(tx, req, fresh.map(m => ({ contactId: m.id, type: 'suppressed', title: 'Added to suppression list', description: reason, data: { phone: k.phone, email: k.email } })));
      await emitBulkEvent(app, tx, 'contact.suppressed', fresh.map(m => m.id), { phone: k.phone, email: k.email, reason }, req?.auth ?? null);
    }
    return matched.map(({ suppressedAt: _s, ...m }) => m);
  }

  /** Clears `suppressed_at` on contacts matching the keys unless another suppression still covers them. */
  async function unsuppressContacts(tx: DbTx, k: SuppressionKeys, req: FastifyRequest | null) {
    const stillCovered = sql`exists (select 1 from ${suppressions} s where (s.phone_e164 is not null and s.phone_e164 = ${contacts.phoneE164}) or (s.email is not null and s.email = ${contacts.email}))`;
    const rows = await tx.update(contacts).set({ suppressedAt: null })
      .where(and(isNull(contacts.deletedAt), isNotNull(contacts.suppressedAt), contactMatch(k), sql`not ${stillCovered}`)).returning({ id: contacts.id });
    await recordActivities(tx, req, rows.map(r => ({ contactId: r.id, type: 'unsuppressed', title: 'Removed from suppression list', data: { phone: k.phone, email: k.email } })));
    return rows.length;
  }

  interface AddResult { row: Row | null; alreadySuppressed: boolean; matchedContacts: number }
  async function addOne(tx: DbTx, k: SuppressionKeys, opts: { reason: string | null; source: string }, req: FastifyRequest | null): Promise<AddResult> {
    const existing = await findMatches(tx, k);
    const coveredPhone = !k.phone || existing.some(e => e.phoneE164 === k.phone);
    const coveredEmail = !k.email || existing.some(e => e.email === k.email);
    if (coveredPhone && coveredEmail) return { row: existing[0] ?? null, alreadySuppressed: true, matchedContacts: 0 };
    const matched = await suppressContacts(tx, k, req, opts.reason);
    const first = matched[0] ?? null;
    const [row] = await tx.insert(suppressions).values({
      id: newId(), phoneE164: coveredPhone ? null : k.phone, phoneNational: coveredPhone ? null : k.phoneNational, email: coveredEmail ? null : k.email,
      contactId: first?.id ?? null, reason: opts.reason, source: opts.source, snapshot: first,
      ...(req?.auth ? { createdByActor: req.auth.kind, createdById: req.auth.id } : { createdByActor: 'system' as const }),
    }).returning();
    return { row: row!, alreadySuppressed: false, matchedContacts: matched.length };
  }

  return {
    keys: suppressionKeys,

    /** Single code path used by contacts create/update to refuse suppressed identities. */
    async check(input: { phone?: string | null; email?: string | null }) {
      const k = suppressionKeys(input);
      if (!k) return { suppressed: false, phone: null, email: null, matches: [] as SuppressionDto[] };
      const rows = await findMatches(db, k);
      return { suppressed: rows.length > 0, phone: k.phone, email: k.email, matches: rows.map(r => toDto(r, null)) };
    },
    async isSuppressed(input: { phone?: string | null; email?: string | null }): Promise<boolean> {
      const k = suppressionKeys(input);
      if (!k) return false;
      const [r] = await db.select({ id: suppressions.id }).from(suppressions).where(keyMatch(k)).limit(1);
      return !!r;
    },

    async add(input: { phone?: string; email?: string; reason?: string; source?: string }, req: FastifyRequest): Promise<SuppressionDto> {
      const k = suppressionKeys(input);
      if (!k) throw badRequest('A valid phone or email is required', { phone: input.phone, email: input.email });
      const r = await db.transaction(async (tx) => {
        const res = await addOne(tx, k, { reason: input.reason ?? null, source: input.source ?? 'manual' }, req);
        if (res.alreadySuppressed) throw conflict('already_suppressed', 'This phone/email is already suppressed', { existingId: res.row?.id });
        await audit(tx, req, { action: 'suppression.create', entityType: 'suppression', entityId: res.row!.id, changes: { after: { phone: k.phone, email: k.email, matchedContacts: res.matchedContacts } } });
        return res.row!;
      });
      return toDto(r, null);
    },

    async bulk(input: { entries: { phone?: string; email?: string }[]; reason?: string; source?: string }, req: FastifyRequest) {
      const out = { added: 0, alreadySuppressed: 0, invalid: 0, matchedContacts: 0 };
      await db.transaction(async (tx) => {
        for (const e of input.entries) {
          const k = suppressionKeys(e);
          if (!k) { out.invalid++; continue; }
          const res = await addOne(tx, k, { reason: input.reason ?? null, source: input.source ?? 'bulk' }, req);
          if (res.alreadySuppressed) out.alreadySuppressed++; else { out.added++; out.matchedContacts += res.matchedContacts; }
        }
        await audit(tx, req, { action: 'suppression.bulk', entityType: 'suppression', changes: { after: out } });
      });
      return out;
    },

    async remove(id: string, req: FastifyRequest) {
      await db.transaction(async (tx) => {
        const [row] = await tx.delete(suppressions).where(eq(suppressions.id, id)).returning();
        if (!row) throw notFound('Suppression');
        const restored = await unsuppressContacts(tx, { phone: row.phoneE164, phoneNational: row.phoneNational, email: row.email }, req);
        await audit(tx, req, { action: 'suppression.delete', entityType: 'suppression', entityId: id, changes: { before: { phone: row.phoneE164, email: row.email }, after: { restoredContacts: restored } } });
      });
    },

    async list(q: { q?: string; cursor?: string; limit: number }) {
      const c = decodeCursor<{ t: string; i: string }>(q.cursor);
      const term = q.q?.trim();
      const search = !term ? undefined
        : /^\+?\d+$/.test(term) ? sql`${suppressions.phoneNational} like ${term.replace(/^\+?91/, '') + '%'} or ${suppressions.phoneE164} like ${'+' + term.replace(/^\+/, '') + '%'}`
        : sql`${suppressions.email} ilike ${'%' + term + '%'}`;
      const rows = await db.select({ s: suppressions, live: { id: contacts.id, name: contacts.name, email: contacts.email, phone: contacts.phoneE164, lifecycle: contacts.lifecycle } })
        .from(suppressions).leftJoin(contacts, eq(contacts.id, suppressions.contactId))
        .where(and(search, c ? sql`(${suppressions.createdAt}, ${suppressions.id}) < (${new Date(c.t)}, ${c.i}::uuid)` : undefined))
        .orderBy(desc(suppressions.createdAt), desc(suppressions.id)).limit(q.limit + 1);
      const hasMore = rows.length > q.limit;
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        data: page.map(r => toDto(r.s, r.live?.id ? r.live : null)),
        pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.s.createdAt.toISOString(), i: last.s.id }) : null },
      };
    },

    /** Re-evaluates a single contact's `suppressed_at` from the suppressions table (used after restore / identity changes). */
    async syncContact(exec: Db | DbTx, contactId: string): Promise<boolean> {
      const rows = await exec.update(contacts).set({
        suppressedAt: sql`case when exists (select 1 from ${suppressions} s where (s.phone_e164 is not null and s.phone_e164 = ${contacts.phoneE164}) or (s.email is not null and s.email = ${contacts.email})) then coalesce(${contacts.suppressedAt}, now()) else null end`,
      }).where(eq(contacts.id, contactId)).returning({ suppressedAt: contacts.suppressedAt });
      return !!rows[0]?.suppressedAt;
    },
  };
}
