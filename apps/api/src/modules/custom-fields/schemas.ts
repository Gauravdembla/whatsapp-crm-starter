import { z } from 'zod';
import { CUSTOM_FIELD_STORAGES, CUSTOM_FIELD_TYPES } from '@aoe/shared';

export const customFieldDto = z.object({
  id: z.string().uuid(), key: z.string(), label: z.string(), description: z.string().nullable(),
  type: z.enum(CUSTOM_FIELD_TYPES), storage: z.enum(CUSTOM_FIELD_STORAGES), columnName: z.string().nullable(),
  showInTable: z.boolean(), isSystem: z.boolean(), isSensitive: z.boolean(), options: z.array(z.string()).nullable(),
  position: z.number(), createdAt: z.date(), updatedAt: z.date(), archivedAt: z.date().nullable(),
});
export type CustomFieldDto = z.infer<typeof customFieldDto>;

export const createCustomFieldBody = z.object({
  label: z.string().trim().min(1).max(120),
  description: z.string().max(1000).nullable().optional(),
  type: z.enum(CUSTOM_FIELD_TYPES).default('string'),
  showInTable: z.boolean().default(false),
  isSensitive: z.boolean().default(false),
  options: z.array(z.string().trim().min(1)).max(200).nullable().optional(),
  position: z.number().int().min(0).optional(),
});
export type CreateCustomFieldInput = z.infer<typeof createCustomFieldBody>;

export const patchCustomFieldBody = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(1000).nullable().optional(),
  type: z.enum(CUSTOM_FIELD_TYPES).optional(),
  showInTable: z.boolean().optional(),
  isSensitive: z.boolean().optional(),
  options: z.array(z.string().trim().min(1)).max(200).nullable().optional(),
  position: z.number().int().min(0).optional(),
});
export type PatchCustomFieldInput = z.infer<typeof patchCustomFieldBody>;

export const listCustomFieldsQuery = z.object({ includeArchived: z.stringbool().default(false) });
export const indexResponse = z.object({ ok: z.literal(true), indexName: z.string() });
