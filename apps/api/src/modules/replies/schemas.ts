import { z } from 'zod';
import { REPLY_INTERESTS } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';

export const OPT_OUT_CHECKS = ['pending', 'unsubscribe', 'keep', 'unsure'] as const;

export const repliesRangeQuery = z.object({
  from: z.coerce.date().optional().describe('Inclusive lower bound on when the reply arrived'),
  to: z.coerce.date().optional().describe('Exclusive upper bound'),
  q: z.string().trim().max(200).optional().describe('Substring of the reply text, case-insensitive'),
  type: z.string().trim().max(40).optional().describe('button / text / image / audio / ...'),
  optOut: z.coerce.boolean().optional().describe('Only replies that opted the contact out, or only those that did not'),
});

export const replyGroupDto = z.object({
  isIgnored: z.boolean().describe('True when an ignore rule already hides this reply'),
  text: z.string().nullable().describe('The reply as it was sent. Null for a message with no text, such as an image.'),
  type: z.string(),
  count: z.number().describe('How many times this exact reply arrived, ignoring case'),
  contacts: z.number().describe('How many distinct contacts sent it'),
  optOuts: z.number().describe('How many of them were treated as an opt-out'),
  unknownSenders: z.number().describe('Replies from a number with no contact in the CRM'),
  firstAt: z.date(),
  lastAt: z.date(),
});

export const repliesSummaryResponse = z.object({
  data: z.array(replyGroupDto),
  totals: z.object({
    replies: z.number(), contacts: z.number(), optOuts: z.number(), distinctReplies: z.number(), unknownSenders: z.number(),
    ignored: z.number().describe('Replies hidden by an ignore rule in this window, whether or not they are listed'),
  }),
  byType: z.array(z.object({ type: z.string(), count: z.number() })),
  truncated: z.boolean().describe('True when more distinct replies exist than the limit returned'),
});

export const repliesSummaryQuery = repliesRangeQuery.extend({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  includeIgnored: z.coerce.boolean().default(false).describe('Auto-replies matched by an ignore rule are left out unless this is true'),
  onlyIgnored: z.coerce.boolean().default(false).describe('Only the replies an ignore rule hides'),
});

export const replyDto = z.object({
  id: z.number(),
  isIgnored: z.boolean(),
  wamid: z.string(),
  type: z.string(),
  text: z.string().nullable(),
  fromPhone: z.string(),
  isOptOut: z.boolean(),
  optOutCheck: z.enum(OPT_OUT_CHECKS).nullable().describe('AI verdict on a typed reply that did not say stop; null when no check was needed'),
  optOutReason: z.string().nullable(),
  interest: z.enum(REPLY_INTERESTS).nullable().describe('What the reply says about interest, judged by AI or set by staff; null when not judged'),
  interestReason: z.string().nullable(),
  receivedAt: z.date(),
  contactId: z.string().uuid().nullable(),
  contactName: z.string().nullable(),
});

export const listRepliesQuery = pageQuery.merge(repliesRangeQuery).extend({
  text: z.string().max(2000).optional().describe('Exact reply text, ignoring case - the value a summary row returns'),
  includeIgnored: z.coerce.boolean().default(false),
  optOutCheck: z.enum(OPT_OUT_CHECKS).optional().describe('Only replies with this AI verdict, e.g. unsure = waiting for a person'),
  onlyIgnored: z.coerce.boolean().default(false),
  interest: z.enum(REPLY_INTERESTS).optional().describe('Only replies judged this way, e.g. interested'),
});

export const setInterestBody = z.object({ interest: z.enum(REPLY_INTERESTS) });

export const interestBackfillBody = z.object({
  days: z.number().int().min(1).max(365).default(30).describe('Judge typed replies from the last N days that were never judged for interest'),
});
export const interestBackfillResult = z.object({ queued: z.number().describe('Replies handed to the AI; each takes a few seconds') });

export const REPLY_MATCH_KINDS = ['exact', 'contains', 'starts_with'] as const;

export const ignoreRuleDto = z.object({
  id: z.string().uuid(),
  pattern: z.string().nullable(),
  match: z.enum(REPLY_MATCH_KINDS),
  type: z.string().nullable().describe('Only replies of this kind — button, text, reaction, image …'),
  note: z.string().nullable(),
  isEnabled: z.boolean(),
  matched: z.number().describe('How many stored replies this rule currently hides'),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const createIgnoreRuleBody = z.object({
  pattern: z.string().trim().min(1).max(2000).nullable().optional().describe('Compared case-insensitively. LIKE characters are matched literally.'),
  match: z.enum(REPLY_MATCH_KINDS).default('exact'),
  type: z.string().trim().min(1).max(40).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional().describe('Why this is noise — shown in the rules list'),
  isEnabled: z.boolean().default(true),
}).refine((b) => Boolean(b.pattern?.trim()) || Boolean(b.type), { message: 'Give a pattern, a kind, or both', path: ['pattern'] });

export const patchIgnoreRuleBody = z.object({
  pattern: z.string().trim().min(1).max(2000).nullable().optional(),
  match: z.enum(REPLY_MATCH_KINDS).optional(),
  type: z.string().trim().min(1).max(40).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  isEnabled: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' });

export const ignoreRuleResult = z.object({ rule: ignoreRuleDto, hidden: z.number().describe('Replies hidden by this change') });
