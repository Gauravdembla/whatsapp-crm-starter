import { z } from 'zod';
import { CONTACT_LIFECYCLES } from '@aoe/shared';
import { filterNode } from '../contacts/schemas.js';

export const BULK_OPS = ['tag', 'edit', 'delete', 'lifecycle', 'suppress'] as const;
export type BulkOpName = (typeof BULK_OPS)[number];

export const bulkTarget = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(50_000) }),
  z.object({ where: filterNode }),
]);
export type BulkTargetInput = z.infer<typeof bulkTarget>;

const tagNames = z.array(z.string().trim().min(1).max(100)).min(1).max(50);

export const bulkTagBody = z.object({ target: bulkTarget, tags: tagNames, mode: z.enum(['add', 'remove']).default('add') });
export const bulkEditSet = z.object({
  lifecycle: z.enum(CONTACT_LIFECYCLES).optional(),
  name: z.string().trim().max(200).nullable().optional(),
  ownerId: z.string().uuid().nullable().optional(),
  customFields: z.record(z.string().min(1).max(120), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
}).refine(s => Object.keys(s).length > 0 && (s.lifecycle !== undefined || s.name !== undefined || s.ownerId !== undefined || Object.keys(s.customFields ?? {}).length > 0), { message: 'set must change at least one field' });
export const bulkEditBody = z.object({ target: bulkTarget, set: bulkEditSet });
export const bulkDeleteBody = z.object({ target: bulkTarget });
export const bulkLifecycleBody = z.object({ target: bulkTarget, lifecycle: z.enum(CONTACT_LIFECYCLES) });
export const bulkSuppressBody = z.object({ target: bulkTarget, reason: z.string().trim().max(500).nullable().optional() });

export type BulkTagInput = z.infer<typeof bulkTagBody>;
export type BulkEditInput = z.infer<typeof bulkEditBody>;
export type BulkLifecycleInput = z.infer<typeof bulkLifecycleBody>;
export type BulkSuppressInput = z.infer<typeof bulkSuppressBody>;

export const bulkAccepted = z.object({ jobId: z.string().uuid(), estimatedTotal: z.number().nullable() });
