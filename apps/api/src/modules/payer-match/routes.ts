import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { badRequest } from '../../lib/errors.js';
import { pgArray } from '../../lib/sql.js';
import { accountHolderWords, noteNameWords, payerSurname, scorePayer, verdict, type PayerCandidate } from './score.js';

const query = z.object({
  name: z.string().trim().min(2).max(120).describe('The payer name shown at the top of the screenshot, e.g. "Manisha CC"'),
  bankName: z.string().trim().max(160).optional().describe('The "From:" name with the bank, e.g. "MS MANISHA C C (Standard Chartered)"'),
  last4: z.string().trim().regex(/^\d{4}$/).describe('The last four digits of the payer\'s number on the screenshot'),
  upiHandle: z.string().trim().max(80).optional().describe('The visible part of the payer\'s UPI id, e.g. "cc-1@okicici"'),
  note: z.string().trim().max(200).optional().describe('The note on the payment, e.g. "soha s": often the customer\'s name when someone else paid'),
  upiId: z.string().trim().max(40).optional().describe('UPI transaction id, to say whether the payment is already in the CRM'),
  amount: z.coerce.number().positive().max(10_000_000).optional().describe('Amount paid, in rupees: a payment entered by hand with "Gpay" as its id is found by person, amount and day'),
  paidAt: z.coerce.date().describe('Date and time on the screenshot, India time with offset'),
});
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const candidateDto = z.object({
  id: z.string().uuid(), name: z.string().nullable(), phone: z.string(), email: z.string().nullable(), lifecycle: z.string(), leadSource: z.string().nullable(),
  lastBatch: z.string().nullable(), lastMessagedAt: z.date().nullable(), yesPressedAt: z.date().nullable(), score: z.number(), signals: z.array(z.string()),
  foundBy: z.enum(['phone', 'name']).describe('phone: the payer\'s last four digits; name: a name in the note or on the account (someone paid for them)'),
  payments: z.array(z.object({ product: z.string().nullable(), amount: z.string(), paidAt: z.date(), provider: z.string() })).describe('Their earlier captured payments, newest first (10 at most): what they bought settles the programme'),
});
const resultDto = z.object({
  verdict: z.enum(['confident', 'ambiguous', 'none']).describe('confident: fill the form with the first candidate; otherwise ask a person'),
  alreadyRecorded: z.boolean().describe('The payment is already in the CRM: by its UPI transaction id, or a candidate paid the same amount that day'),
  alreadyRecordedBy: z.enum(['payment id', 'same person, amount and day']).nullable().describe('How it was found, when alreadyRecorded'),
  candidates: z.array(candidateDto),
});

/**
 * the owner (25 Oct 2026): a GPay screenshot posted in the payments group is entered in the JotForm form by the AoE AI
 * software. This finds the payer the way it was done by hand: last four digits, name, email or UPI handle, and a send or
 * a Yes just before paying. Read-only.
 */
const payerMatchRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/payments/payer-match', {
    preHandler: app.requireScope('payments:read', ['admin', 'manager']),
    schema: { tags: ['payments'], summary: 'Who paid, from a payment screenshot: ranked CRM contacts and whether one is clear enough to submit', querystring: query, response: { 200: resultDto } },
  }, async (req) => {
    const q = req.query;
    if (Number.isNaN(q.paidAt.getTime())) throw badRequest('paidAt is not a date');
    const cols = sql`c.id, c.name, c.phone_e164 as phone, c.email, c.lifecycle::text as lifecycle, coalesce(c.primary_lead_source, c.lead_source) as lead_source,
        c.wa_batch_label as last_batch, c.last_wa_export_at as last_messaged_at,
        (select max(y.pressed_at) from webinar_yes_checks y where y.contact_id = c.id and y.pressed_at <= ${q.paidAt}) as yes_pressed_at`;
    const byPhone = (await app.db.execute(sql`select ${cols} from contacts c
      where right(c.phone_e164, 4) = ${q.last4} and c.phone_e164 is not null and c.deleted_at is null limit 2000`)).rows as Record<string, unknown>[];
    // A family payment: the customer is named in the note or holds the account, on another number. Trigram index on search_text.
    const words = [...new Set([...noteNameWords(q.note), ...accountHolderWords(q.bankName)])].slice(0, 4);
    const byName = words.length ? (await app.db.execute(sql`select ${cols} from contacts c
      where c.deleted_at is null and c.phone_e164 is not null and (${sql.join(words.map((w) => sql`c.search_text ilike ${`%${w}%`}`), sql` or `)})
      order by (c.lifecycle = 'customer') desc, c.last_wa_export_at desc nulls last limit 300`)).rows as Record<string, unknown>[] : [];
    const seen = new Set<string>();
    const candidates: PayerCandidate[] = [...byPhone.map((r) => ({ r, foundBy: 'phone' as const })), ...byName.map((r) => ({ r, foundBy: 'name' as const }))]
      .filter(({ r }) => !seen.has(r.id as string) && (seen.add(r.id as string), true)).map(({ r, foundBy }) => ({
        id: r.id as string, name: (r.name as string | null) ?? null, phone: r.phone as string, email: (r.email as string | null) ?? null, lifecycle: r.lifecycle as string,
        leadSource: (r.lead_source as string | null) ?? null, lastBatch: (r.last_batch as string | null) ?? null,
        lastMessagedAt: r.last_messaged_at ? new Date(r.last_messaged_at as string) : null, yesPressedAt: r.yes_pressed_at ? new Date(r.yes_pressed_at as string) : null, foundBy,
      }));
    const surname = payerSurname(q.bankName, q.name);
    const ranked = candidates.map((c) => scorePayer(c, { names: [q.name, accountHolderWords(q.bankName).join(' ')], surname, note: q.note ?? null, upiHandle: q.upiHandle ?? null, paidAt: q.paidAt }))
      .filter((c) => c.signals.some((s) => /^(name shares|email|UPI|named in the payment note|surname)/.test(s)))
      .filter((c) => c.foundBy === 'phone' || c.signals.some((s) => s.startsWith('named in the payment note')) || c.lifecycle === 'customer')
      .sort((a, b) => b.score - a.score);
    const scored = ranked.slice(0, 5);
    const ids = scored.map((c) => c.id);
    const pays = ids.length ? ((await app.db.execute(sql`select contact_id, product, amount::text as amount, paid_at, provider from payments
      where contact_id = any(${pgArray(ids, 'uuid')}) and status = 'captured' order by paid_at desc`)).rows as { contact_id: string; product: string | null; amount: string; paid_at: string; provider: string }[]) : [];
    const withPayments = scored.map((c) => ({ ...c, payments: pays.filter((p) => p.contact_id === c.id).slice(0, 10).map((p) => ({ product: p.product, amount: p.amount, paidAt: new Date(p.paid_at), provider: p.provider })) }));
    const byId = q.upiId ? ((await app.db.execute(sql`select 1 from payments where external_id = ${q.upiId} or metadata->>'paymentReference' = ${q.upiId} limit 1`)).rows.length > 0) : false;
    // Payments entered by hand carry "Gpay" as their id (27–28 Oct 2026), so the same person paying the same amount that day counts too.
    const sameDay = !byId && q.amount !== undefined && withPayments.some((c) => c.payments.some((p) => Number(p.amount) === q.amount && istDay(p.paidAt) === istDay(q.paidAt)));
    const alreadyRecordedBy = byId ? 'payment id' as const : sameDay ? 'same person, amount and day' as const : null;
    return { verdict: verdict(ranked), alreadyRecorded: alreadyRecordedBy !== null, alreadyRecordedBy, candidates: withPayments };
  });
};
export default payerMatchRoutes;
