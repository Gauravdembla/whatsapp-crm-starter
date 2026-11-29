import { z } from 'zod';
import { pageQuery, paged } from '../../lib/pagination.js';

export const suppressionContactSnapshot = z.object({
  id: z.string().uuid(), name: z.string().nullable(), email: z.string().nullable(), phone: z.string().nullable(), lifecycle: z.string().nullable(),
});
export const suppressionDto = z.object({
  id: z.string().uuid(), phone: z.string().nullable(), phoneLegacy: z.string().nullable(), email: z.string().nullable(),
  reason: z.string().nullable(), source: z.string(), contactId: z.string().uuid().nullable(),
  contact: suppressionContactSnapshot.nullable(), createdAt: z.date(),
});
export type SuppressionDto = z.infer<typeof suppressionDto>;

export const listSuppressionsQuery = pageQuery.extend({ q: z.string().trim().max(200).optional() });
export const pagedSuppressions = paged(suppressionDto);

const entry = z.object({ phone: z.string().trim().max(40).optional(), email: z.string().trim().max(320).optional() });
export const createSuppressionBody = entry.extend({ reason: z.string().trim().max(500).optional(), source: z.string().trim().max(50).optional() });
export const bulkSuppressionBody = z.object({
  entries: z.array(entry).min(1).max(1000),
  reason: z.string().trim().max(500).optional(),
  source: z.string().trim().max(50).optional(),
});
export const bulkSuppressionResponse = z.object({ added: z.number(), alreadySuppressed: z.number(), invalid: z.number(), matchedContacts: z.number() });
export const checkSuppressionQuery = entry;
export const checkSuppressionResponse = z.object({
  suppressed: z.boolean(), phone: z.string().nullable(), email: z.string().nullable(), matches: z.array(suppressionDto),
});
