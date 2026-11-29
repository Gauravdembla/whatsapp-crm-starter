import type { z } from 'zod';
import type { createIgnoreRuleBody, listRepliesQuery, patchIgnoreRuleBody, repliesSummaryQuery } from './schemas.js';

export type RepliesSummaryQuery = z.infer<typeof repliesSummaryQuery>;
export type ListRepliesQuery = z.infer<typeof listRepliesQuery>;
export type CreateIgnoreRuleInput = z.infer<typeof createIgnoreRuleBody>;
export type PatchIgnoreRuleInput = z.infer<typeof patchIgnoreRuleBody>;
