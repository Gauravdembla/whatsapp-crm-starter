import { z } from 'zod';
import { PAYMENT_FIELDS } from './settings.js';

export const mappingSchema = z.object(Object.fromEntries(PAYMENT_FIELDS.map((f) => [f, z.string().trim().min(1).max(20).nullable().optional()])) as Record<(typeof PAYMENT_FIELDS)[number], z.ZodOptional<z.ZodNullable<z.ZodString>>>);

export const settingsDto = z.object({
  formId: z.string(), apiBase: z.string(), mapping: mappingSchema, hasApiKey: z.boolean().describe('An API key is saved; the key itself is never returned'),
});
export const settingsBody = z.object({
  formId: z.string().trim().regex(/^\d{6,32}$/, 'The form id is the number in the form\'s address').optional(),
  apiBase: z.string().trim().url().max(200).optional(),
  mapping: mappingSchema.optional(),
  apiKey: z.string().trim().min(16).max(200).optional().describe('Write-only: JotForm → Settings → API'),
});

export const questionDto = z.object({ qid: z.string(), type: z.string(), text: z.string(), name: z.string(), order: z.number(), options: z.array(z.string()).nullable(), required: z.boolean() });
export const questionsDto = z.object({ questions: z.array(questionDto), suggested: mappingSchema });

export const recordPaymentBody = z.object({
  contactId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(8).max(20).describe('As the sheet writes it; the CRM does not add +91'),
  email: z.string().trim().email().max(200).nullable().optional(),
  amount: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Amount in rupees, e.g. 5999'),
  paidAt: z.coerce.date(),
  source: z.string().trim().min(1).max(100).describe('Written exactly as it should appear in the sheet, e.g. Gpay'),
  paymentId: z.string().trim().min(1).max(100),
  product: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export const recordPaymentDto = z.object({ submissionId: z.string(), url: z.string().nullable(), fields: z.record(z.string(), z.string()).describe('Which form question each value went to') });
