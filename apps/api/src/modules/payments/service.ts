import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { contacts, payments } from '@aoe/db';
import { normalisePhone, toEmail } from '@aoe/normaliser';
import { newId } from '../../lib/ids.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { emitEvent } from '../../lib/events.js';
import { recordActivities } from '../contacts/activities.js';
import { contactSummary } from '../contacts/events.js';
import { contactsService } from '../contacts/service.js';
import { suppressionsService } from '../suppressions/service.js';
import type { ContactDetailDto, PatchContactInput } from '../contacts/schemas.js';
import type { CreatePaymentInput, ListPaymentsQuery, PaymentDto } from './schemas.js';

type PaymentRow = typeof payments.$inferSelect;
const toDto = (r: PaymentRow): PaymentDto => ({ ...r, metadata: r.metadata ?? null, raw: r.raw ?? null });

interface Identity { phone: string | null; email: string | null }

function identify(input: { phone?: string; email?: string }): Identity {
  const rawPhone = input.phone?.trim();
  const rawEmail = input.email?.trim();
  let phone: string | null = null;
  if (rawPhone) {
    const p = normalisePhone(rawPhone);
    if (!p.ok) throw badRequest(`Invalid phone number (${p.reason})`, { field: 'phone', value: rawPhone });
    phone = p.value!.e164;
  }
  const email = rawEmail ? toEmail(rawEmail) : null;
  if (rawEmail && !email) throw badRequest('Invalid email address', { field: 'email', value: rawEmail });
  if (!phone && !email) throw badRequest('A valid phone or email is required');
  return { phone, email };
}

export function paymentsService(app: FastifyInstance) {
  const db = app.db;
  const contactsSvc = contactsService(app);
  const supp = suppressionsService(app);

  /** Phone wins over email: a WhatsApp CRM keys people on their number. */
  async function findContact(ident: Identity) {
    const [byPhone] = ident.phone
      ? await db.select().from(contacts).where(and(eq(contacts.phoneE164, ident.phone), sql`${contacts.deletedAt} is null`)).limit(1)
      : [];
    if (byPhone) return byPhone;
    const [byEmail] = ident.email
      ? await db.select().from(contacts).where(and(eq(contacts.email, ident.email), sql`${contacts.deletedAt} is null`)).limit(1)
      : [];
    return byEmail ?? null;
  }

  /**
   * Find-or-create the payer. An existing contact keeps every value it already has: only empty
   * name/email/phone are filled, tags are added, custom fields merged, and the lifecycle promoted
   * to `customer`. A suppressed person is never un-suppressed — the payment is still recorded.
   */
  async function resolveContact(input: CreatePaymentInput, ident: Identity, req: FastifyRequest) {
    const existing = await findContact(ident);
    if (!existing) {
      const r = await contactsSvc.create({
        name: input.name ?? null, phone: ident.phone, email: ident.email, lifecycle: 'customer',
        ...(input.tags ? { tags: input.tags } : {}), ...(input.customFields ? { customFields: input.customFields } : {}),
      }, { upsert: true, createUnknownFields: false, allowSuppressed: true }, req);
      return { contact: r.contact, created: true, lifecycleChanged: false };
    }
    // Adding an identity that is itself on the suppression list would trip the contact guard; skip it.
    const addPhone = !existing.phoneE164 && ident.phone && !(await supp.isSuppressed({ phone: ident.phone })) ? ident.phone : undefined;
    const addEmail = !existing.email && ident.email && !(await supp.isSuppressed({ email: ident.email })) ? ident.email : undefined;
    const promote = existing.lifecycle !== 'customer';
    const patch: PatchContactInput = {
      ...(existing.name || !input.name ? {} : { name: input.name }),
      ...(addPhone ? { phone: addPhone } : {}), ...(addEmail ? { email: addEmail } : {}),
      ...(promote ? { lifecycle: 'customer' as const } : {}),
      ...(input.customFields ? { customFields: input.customFields } : {}),
      ...(input.tags?.length ? { tags: { add: input.tags } } : {}),
    };
    const contact = Object.keys(patch).length
      ? await contactsSvc.patch(existing.id, patch, { createUnknownFields: false }, req)
      : await contactsSvc.get(existing.id, req);
    return { contact, created: false, lifecycleChanged: promote };
  }

  const summaryOf = (c: ContactDetailDto) => contactSummary({ id: c.id, lifecycle: c.lifecycle, name: c.name, email: c.email, phoneE164: c.phone, whatsappE164: c.whatsapp });

  async function record(input: CreatePaymentInput, req: FastifyRequest) {
    const ident = identify(input);
    const { contact, created, lifecycleChanged } = await resolveContact(input, ident, req);
    const paidAt = input.paidAt ?? new Date();
    const values = {
      contactId: contact.id, externalId: input.externalId ?? null, provider: input.provider, amount: input.amount,
      currency: input.currency, status: input.status, description: input.description ?? null, product: input.product ?? null,
      paidAt, metadata: input.metadata ?? null, raw: input.raw ?? null,
    };
    const mutable = { status: values.status, amount: values.amount, currency: values.currency, description: values.description, product: values.product, paidAt, metadata: values.metadata, raw: values.raw, updatedAt: sql`now()` };

    // Append-only. The unique index on (provider, external_id) turns a provider replaying its
    // webhook into an update of that one row (captured -> refunded); payments with no external id
    // always append. The upsert on the insert path closes the race between the lookup and the write.
    const prior = input.externalId
      ? (await db.select().from(payments).where(and(eq(payments.provider, input.provider), eq(payments.externalId, input.externalId))).limit(1))[0] ?? null
      : null;
    const [row] = prior
      ? await db.update(payments).set(mutable).where(eq(payments.id, prior.id)).returning()
      : await db.insert(payments).values({ id: newId(), ...values, ...(req.auth ? { createdByActor: req.auth.kind, createdById: req.auth.id } : {}) })
        .onConflictDoUpdate({ target: [payments.provider, payments.externalId], targetWhere: sql`${payments.externalId} is not null`, set: mutable }).returning();

    const payment = toDto(row!);
    const paymentCreated = !prior && row!.createdAt.getTime() === row!.updatedAt.getTime();
    const statusChanged = Boolean(prior && prior.status !== payment.status);
    if (paymentCreated || statusChanged) {
      await recordActivities(db, req, [{
        contactId: contact.id, type: 'payment',
        title: statusChanged
          ? `Payment ${prior!.status} → ${payment.status}: ${payment.currency} ${payment.amount}`
          : `Payment ${payment.status}: ${payment.currency} ${payment.amount}${payment.product ? ` — ${payment.product}` : ''}`,
        description: payment.description ?? null,
        data: { paymentId: payment.id, amount: payment.amount, currency: payment.currency, status: payment.status, provider: payment.provider, product: payment.product, externalId: payment.externalId },
        occurredAt: paidAt,
      }]);
    }
    await audit(db, req, { action: paymentCreated ? 'payment.create' : 'payment.update', entityType: 'payment', entityId: payment.id, changes: { after: { contactId: contact.id, provider: payment.provider, externalId: payment.externalId, amount: payment.amount, status: payment.status } } });
    // `contact.lifecycle_changed` rides on the contact patch itself (emitUpdateEvents), so it is not re-emitted here.
    await emitEvent(app, db, { type: 'payment.recorded', aggregateType: 'payment', aggregateId: payment.id, payload: { payment, contact: summaryOf(contact), created: paymentCreated }, actor: req.auth });
    return { payment, contact, contactCreated: created, paymentCreated, lifecycleChanged };
  }

  async function get(id: string): Promise<PaymentDto> {
    const [r] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
    if (!r) throw notFound('Payment');
    return toDto(r);
  }

  async function page(where: ReturnType<typeof and>, cursor: string | undefined, limit: number) {
    const c = decodeCursor<{ t: string; i: string }>(cursor);
    const rows = await db.select().from(payments).where(and(
      where, c ? sql`(${payments.paidAt}, ${payments.id}) < (${new Date(c.t)}::timestamptz, ${c.i}::uuid)` : undefined,
    )).orderBy(desc(payments.paidAt), desc(payments.id)).limit(limit + 1);
    const hasMore = rows.length > limit;
    const data = rows.slice(0, limit);
    const last = data.at(-1);
    return { data: data.map(toDto), pageInfo: { hasMore, nextCursor: hasMore && last ? encodeCursor({ t: last.paidAt.toISOString(), i: last.id }) : null } };
  }

  return {
    record, get,

    list: (q: ListPaymentsQuery) => page(and(
      q.contactId ? eq(payments.contactId, q.contactId) : undefined,
      q.provider ? eq(payments.provider, q.provider) : undefined,
      q.status ? eq(payments.status, q.status) : undefined,
      q.from ? gte(payments.paidAt, q.from) : undefined,
      q.to ? lt(payments.paidAt, q.to) : undefined,
    ), q.cursor, q.limit),

    /** The contact's trail newest first plus the lifetime value the dashboard shows above it. */
    async forContact(contactId: string, cursor: string | undefined, limit: number) {
      const [c] = await db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, contactId), sql`${contacts.deletedAt} is null`)).limit(1);
      if (!c) throw notFound('Contact');
      const [totals] = await db.select({
        lifetimeValue: sql<string>`coalesce(sum(${payments.amount}) filter (where ${payments.status} = 'captured'), 0)::text`,
        currency: sql<string | null>`(array_agg(${payments.currency} order by ${payments.paidAt} desc))[1]`,
        count: sql<number>`count(*)::int`,
        capturedCount: sql<number>`count(*) filter (where ${payments.status} = 'captured')::int`,
      }).from(payments).where(eq(payments.contactId, contactId));
      const p = await page(eq(payments.contactId, contactId), cursor, limit);
      return { ...p, totals: { ...totals!, currency: totals!.currency ?? 'INR' } };
    },

    async patch(id: string, body: { status?: string; description?: string | null; metadata?: Record<string, unknown> | null }, req: FastifyRequest): Promise<PaymentDto> {
      const before = await get(id);
      const [row] = await db.update(payments).set({
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.metadata !== undefined ? { metadata: body.metadata } : {}),
        updatedAt: sql`now()`,
      }).where(eq(payments.id, id)).returning();
      const payment = toDto(row!);
      if (body.status && body.status !== before.status) {
        await recordActivities(db, req, [{
          contactId: payment.contactId, type: 'payment', title: `Payment ${before.status} → ${payment.status}: ${payment.currency} ${payment.amount}`,
          data: { paymentId: payment.id, amount: payment.amount, currency: payment.currency, status: payment.status, provider: payment.provider, product: payment.product, before: before.status },
        }]);
      }
      await audit(db, req, { action: 'payment.update', entityType: 'payment', entityId: id, changes: { before: { status: before.status }, after: body } });
      await emitEvent(app, db, { type: 'payment.recorded', aggregateType: 'payment', aggregateId: id, payload: { payment, contactId: payment.contactId, created: false }, actor: req.auth });
      return payment;
    },
  };
}
