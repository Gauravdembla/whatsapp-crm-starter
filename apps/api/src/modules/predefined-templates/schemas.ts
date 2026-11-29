import { z } from 'zod';

export const predefinedTemplateDto = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  values: z.array(z.string()),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const values = z.array(z.string().max(4000)).max(50);
export const createPredefinedTemplateBody = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  values: values.default([]),
});
export const patchPredefinedTemplateBody = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).nullable().optional(),
  values: values.optional(),
});
export const idParam = z.object({ id: z.string().uuid() });
