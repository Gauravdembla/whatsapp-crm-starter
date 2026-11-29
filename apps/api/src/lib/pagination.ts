import { z } from 'zod';
export const pageQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});
export const pageInfo = z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() });
export const paged = <T extends z.ZodTypeAny>(item: T) => z.object({ data: z.array(item), pageInfo: pageInfo });
