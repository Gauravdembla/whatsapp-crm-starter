import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';
import { contactDetailDto } from '../contacts/schemas.js';

export const PAYMENT_PROVIDERS = [
  'razorpay', 'tagmango', 'instamojo', 'gpay', 'paytm', 'rigi', 'bank_transfer', 'manual', 'other',
] as const;
export const PAYMENT_STATUSES = ['captured', 'authorised', 'failed', 'refunded', 'pending'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

const jsonObject = z.record(z.string(), z.unknown());
/** Postgres `numeric` is carried as a string end to end so nothing rounds through a float. */
const money = z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'Use a decimal amount such as "4999.00"');
/** Providers send `amount` as a number as often as a string; both land as a fixed-2 decimal string. */
const moneyInput = z.union([money, z.number().finite()]).transform((v) => (typeof v === 'number' ? v.toFixed(2) : v));

export const paymentDto = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  externalId: z.string().nullable().describe("The provider's own payment id, e.g. a Razorpay pay_XXXX"),
  provider: z.string().describe('razorpay / tagmango / manual / other'),
  amount: money.describe('Decimal string with up to 2 places, e.g. "4999.00"'),
  currency: z.string().describe('ISO 4217 alphabetic code, uppercase'),
  status: z.string().describe('captured / authorised / failed / refunded / pending'),
  description: z.string().nullable(),
  product: z.string().nullable().describe('What was bought — shown on the contact timeline'),
  paidAt: z.date().describe('When the money moved, not when this row was written'),
  metadata: jsonObject.nullable().describe('Your own structured extras'),
  raw: jsonObject.nullable().describe('The untouched provider payload, kept for reconciliation'),
  createdByActor: z.string().nullable(),
  createdById: z.string().uuid().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type PaymentDto = z.infer<typeof paymentDto>;

export const createPaymentBody = z.object({
  phone: z.string().trim().max(40).optional().describe('Any format; normalised to E.164. Phone or email is required'),
  email: z.string().trim().max(320).optional().describe('Normalised (lowercased, gmail dots folded) before matching'),
  name: z.string().trim().max(200).nullable().optional().describe('Only fills a contact whose name is still empty'),
  externalId: z.string().trim().min(1).max(200).optional()
    .describe('Provider payment id. Re-posting the same (provider, externalId) updates that payment instead of adding a second one'),
  provider: z.enum(PAYMENT_PROVIDERS).default('other'),
  amount: moneyInput.describe('Decimal string or number, e.g. "4999.00" or 4999'),
  currency: z.string().trim().length(3).toUpperCase().default('INR'),
  status: z.enum(PAYMENT_STATUSES).default('captured'),
  description: z.string().max(2000).nullable().optional(),
  product: z.string().max(200).nullable().optional(),
  paidAt: z.coerce.date().optional().describe('Defaults to now'),
  metadata: jsonObject.nullable().optional(),
  raw: jsonObject.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional().describe('Added to the contact; never removes existing tags'),
  customFields: z.record(z.string().min(1).max(120), z.unknown()).optional().describe('Merged into the contact; unknown keys are ignored'),
}).refine((b) => Boolean(b.phone?.trim() || b.email?.trim()), { message: 'A phone or an email is required', path: ['phone'] });
export type CreatePaymentInput = z.infer<typeof createPaymentBody>;

export const createPaymentResponse = z.object({
  payment: paymentDto,
  contact: contactDetailDto,
  contactCreated: z.boolean().describe('true when this payment created the contact, false when it matched an existing one'),
  paymentCreated: z.boolean().describe('false when an earlier post of the same (provider, externalId) was updated instead'),
  lifecycleChanged: z.boolean().describe('true when the contact was promoted to `customer` by this payment'),
});

export const patchPaymentBody = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  description: z.string().max(2000).nullable().optional(),
  metadata: jsonObject.nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' });

export const listPaymentsQuery = pageQuery.extend({
  contactId: z.string().uuid().optional(),
  provider: z.enum(PAYMENT_PROVIDERS).optional(),
  status: z.enum(PAYMENT_STATUSES).optional(),
  from: z.coerce.date().optional().describe('Inclusive lower bound on paidAt'),
  to: z.coerce.date().optional().describe('Exclusive upper bound on paidAt'),
});
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;

export const contactPaymentsResponse = z.object({
  data: z.array(paymentDto),
  pageInfo: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
  totals: z.object({
    lifetimeValue: z.string().describe('Sum of captured payments, by currency-major unit, as a decimal string'),
    currency: z.string().describe('Currency of `lifetimeValue`; the contact\'s most used one'),
    count: z.number().describe('Every payment on the trail, whatever the status'),
    capturedCount: z.number(),
  }),
});
