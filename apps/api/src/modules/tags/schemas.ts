import { z } from 'zod';

export const tagDto = z.object({
  id: z.string().uuid(), name: z.string(), color: z.string().nullable(), contactCount: z.number(),
  createdAt: z.date(), updatedAt: z.date(),
});
export type TagDto = z.infer<typeof tagDto>;
export const tagRef = z.object({ id: z.string().uuid(), name: z.string(), color: z.string().nullable() });
export type TagRef = z.infer<typeof tagRef>;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'hex colour like #1a2b3c');
export const createTagBody = z.object({ name: z.string().trim().min(1).max(100), color: color.nullable().optional() });
export const patchTagBody = z.object({ name: z.string().trim().min(1).max(100).optional(), color: color.nullable().optional() });
export const deleteTagQuery = z.object({ force: z.stringbool().default(false) });
export const deleteTagResponse = z.object({ ok: z.literal(true), removedFrom: z.number() });
