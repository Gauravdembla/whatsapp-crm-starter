import { z } from 'zod';

/** One data set's share of a run: how many of the run's people carry that lead source. */
export const dataUsedRow = z.object({
  leadSource: z.string().describe('The contact\'s lead source (primary lead source when the first is empty); "(no lead source)" or "(not in the CRM)" otherwise'),
  people: z.number(),
  chosen: z.boolean().describe('True when the run asked for this data set; a chosen set with 0 people gave nobody'),
  requested: z.number().nullable().describe('The quota asked for this set, when the run used quotas'),
});

export const runDataUsedDto = z.object({
  runId: z.string().uuid(),
  runLabel: z.string().nullable(),
  total: z.number(),
  rows: z.array(dataUsedRow),
});

export const dataUsageQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('First day (IST), inclusive, YYYY-MM-DD'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Last day (IST), inclusive, YYYY-MM-DD'),
});

export const dataUsageDay = z.object({
  day: z.string().describe('YYYY-MM-DD in IST'),
  total: z.number(),
  runs: z.array(z.object({ runId: z.string().uuid(), runLabel: z.string().nullable(), people: z.number() })),
  rows: z.array(z.object({ leadSource: z.string(), people: z.number() })),
});

export const dataUsageDto = z.object({
  from: z.string(),
  to: z.string(),
  total: z.number(),
  days: z.array(dataUsageDay),
});
