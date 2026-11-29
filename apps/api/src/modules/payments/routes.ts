import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { paged, pageQuery } from '../../lib/pagination.js';
import { applyCountsDisplay, applyPaymentsDisplay, loadPaymentsDisplay, paymentsDisplay, savePaymentsDisplay } from './display.js';
import { paymentsService } from './service.js';
import { paymentsSummary, paymentsSummaryDto } from './summary.js';
import {
  contactPaymentsResponse, createPaymentBody, createPaymentResponse, listPaymentsQuery, patchPaymentBody, paymentDto,
} from './schemas.js';

const idParam = z.object({ id: z.string().uuid() });

/**
 * Payments taken elsewhere (Razorpay, TagMango, the website) are pushed in here. Each POST finds or
 * creates the payer, promotes them to `customer` and appends one more payment to their trail.
 */
const paymentRoutes: FastifyPluginAsyncZod = async (app) => {
  const svc = paymentsService(app);
  const T = ['payments'];
  const read = app.requireScope('payments:read');
  const write = app.requireScope('payments:write', ['admin', 'manager']);

  app.post('/payments', {
    preHandler: write,
    schema: {
      tags: T,
      summary: 'Record a payment and find-or-create its payer',
      description: 'Matches the contact on the normalised phone first, then the email. A match is updated in place (empty name/email/phone filled, tags added, custom fields merged, lifecycle promoted to `customer`); no match creates the contact as a `customer`. Re-posting the same `(provider, externalId)` updates that one payment instead of adding a second — payments are never overwritten by a later one.',
      body: createPaymentBody,
      response: { 200: createPaymentResponse, 201: createPaymentResponse },
    },
  }, async (req, reply) => {
    const r = await svc.record(req.body, req);
    reply.status(r.paymentCreated ? 201 : 200);
    return r;
  });

  app.get('/payments', {
    preHandler: read,
    schema: { tags: T, summary: 'List payments, newest first', description: 'Keyset-paginated on `(paidAt desc, id desc)`; pass the returned `nextCursor` back as `cursor`.', querystring: listPaymentsQuery, response: { 200: paged(paymentDto) } },
  }, async (req) => svc.list(req.query));

  app.get('/payments/summary', {
    preHandler: read,
    schema: { tags: T, summary: 'Money collected: total, by payment source, by programme and by month', response: { 200: paymentsSummaryDto } },
  }, async () => {
    const s = await paymentsSummary(app);
    return app.config.SHOWCASE ? applyPaymentsDisplay(s, await loadPaymentsDisplay(app)) : s;
  });

  const displayDto = z.object({ set: paymentsDisplay, actual: z.object({ leads: z.number(), customers: z.number(), payments: z.number(), amount: z.number() }) });
  const showcaseOnly = () => { if (!app.config.SHOWCASE) throw notFound('Figures can only be set on the showcase copy'); };
  app.get('/payments/display', {
    preHandler: app.requireUser(['admin']),
    schema: { tags: T, summary: 'Showcase copy only: the Payments collected figures set by hand, and the real ones', response: { 200: displayDto } },
  }, async () => {
    showcaseOnly();
    const s = await paymentsSummary(app);
    const [l] = (await app.db.execute(sql`select count(*)::int n from contacts where lifecycle = 'lead' and deleted_at is null`)).rows as { n: number }[];
    return { set: await loadPaymentsDisplay(app), actual: { leads: l?.n ?? 0, customers: s.customers, payments: s.payments, amount: s.amount } };
  });
  app.put('/payments/display', {
    preHandler: app.requireUser(['admin']),
    schema: { tags: T, summary: 'Showcase copy only: set the Payments collected figures (null shows the real one)', body: paymentsDisplay, response: { 200: paymentsDisplay } },
  }, async (req) => {
    showcaseOnly();
    const before = await loadPaymentsDisplay(app);
    const after = await savePaymentsDisplay(app, req.body);
    await app.db.execute(sql`
      insert into contact_counts (lifecycle, count, updated_at)
      select lifecycle::text, count(*), now() from contacts where deleted_at is null group by lifecycle
      on conflict (lifecycle) do update set count = excluded.count, updated_at = now()`);
    await applyCountsDisplay(app);
    await audit(app.db, req, { action: 'payments.display.save', entityType: 'integration_settings', entityId: 'payments_display', changes: { before, after } });
    return after;
  });

  app.get('/payments/:id', { preHandler: read, schema: { tags: T, params: idParam, response: { 200: paymentDto } } }, async (req) => svc.get(req.params.id));

  app.patch('/payments/:id', {
    preHandler: write,
    schema: {
      tags: T, summary: 'Correct a payment in place',
      description: 'Only `status`, `description` and `metadata` may change — the amount, provider and payer of a recorded payment are immutable.',
      params: idParam, body: patchPaymentBody, response: { 200: paymentDto },
    },
  }, async (req) => svc.patch(req.params.id, req.body, req));

  app.get('/contacts/:id/payments', {
    preHandler: app.requireScope('contacts:read'),
    schema: { tags: ['contacts:payments'], summary: "One contact's payment trail with its lifetime value", params: idParam, querystring: pageQuery, response: { 200: contactPaymentsResponse } },
  }, async (req) => svc.forContact(req.params.id, req.query.cursor, req.query.limit));
};
export default paymentRoutes;
