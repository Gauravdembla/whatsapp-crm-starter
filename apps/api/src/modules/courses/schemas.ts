import { z } from 'zod';

export const courseDto = z.object({
  id: z.string().uuid(), name: z.string(), code: z.string().nullable(), active: z.boolean(), enrolmentCount: z.number(),
  createdAt: z.date(), updatedAt: z.date(),
});
export type CourseDto = z.infer<typeof courseDto>;
export const courseRef = z.object({ id: z.string().uuid(), name: z.string(), code: z.string().nullable() });

export const createCourseBody = z.object({ name: z.string().trim().min(1).max(200), code: z.string().trim().max(50).nullable().optional(), active: z.boolean().default(true) });
export const patchCourseBody = z.object({ name: z.string().trim().min(1).max(200).optional(), code: z.string().trim().max(50).nullable().optional(), active: z.boolean().optional() });
export const listCoursesQuery = z.object({ includeInactive: z.stringbool().default(false) });
