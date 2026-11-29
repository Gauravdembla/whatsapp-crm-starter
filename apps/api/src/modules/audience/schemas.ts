import { z } from 'zod';
import { AUDIENCE_ADVISORY_CODES, AUDIENCE_ORDERS, DEFAULT_RECENTLY_CONTACTED_DAYS } from '@aoe/shared';
import { filterNode } from '../contacts/schemas.js';

const names = (max: number) => z.array(z.string().trim().min(1).max(200)).max(max);

/** Sources are a union: a contact needs to match only one of them. */
export const leadSourceQuota = z.object({
  source: z.string().trim().min(1).max(200),
  /** 0 = take none from this set (the screen sets it when the set has nobody available). */
  limit: z.number().int().min(0).max(1_000_000),
});

export const audienceInclude = z.object({
  allFresh: z.boolean().default(false),
  /** Every lead, messaged before or not. Used by top-up; the exclusions still apply. */
  allLeads: z.boolean().default(false),
  leadSources: names(500).default([]),
  /**
   * How many to take from each data set, e.g. 10k from one and 20k from another. Each quota is
   * filled in turn, so a source that runs short does not eat into another's share.
   */
  leadSourceQuotas: z.array(leadSourceQuota).max(500).default([]),
  campaignIds: z.array(z.string().uuid()).max(200).default([]),
  batchLabels: names(500).default([]),
  tags: names(200).default([]),
  filter: z.object({ where: filterNode }).nullable().default(null),
  contactIds: z.array(z.string().uuid()).max(100_000).default([]),
  phones: z.array(z.string().min(4).max(32)).max(100_000).default([]),
  /** People whose typed reply in the last N days was judged "interested" (Replies page). Their own run: the recency skip is meant to be off. */
  repliedInterestedDays: z.number().int().min(1).max(365).nullable().default(null),
});

/**
 * Subtracted from the union. `recentlyContactedDays` and `webinarTag` are advisory: the preview
 * always reports how many they match, and `includeRecentlyContacted` / `includeAlreadyRegistered`
 * let the operator keep those people without losing the number.
 */
export const audienceExclude = z.object({
  recentlyContactedDays: z.number().int().min(0).max(365).nullable().default(DEFAULT_RECENTLY_CONTACTED_DAYS),
  /** Rest each person by their behaviour (COOLDOWN_TIERS) instead of one fixed number of days. */
  cooldown: z.boolean().default(false),
  includeRecentlyContacted: z.boolean().default(false),
  webinarTag: z.string().trim().min(1).max(200).nullable().default(null),
  includeAlreadyRegistered: z.boolean().default(false),
  customers: z.boolean().default(true),
  nameHasSpecialCharacters: z.boolean().default(false),
  leadSources: names(500).default([]),
  tags: names(200).default([]),
  campaignIds: z.array(z.string().uuid()).max(200).default([]),
});

export const audienceDefinition = z.object({
  include: audienceInclude.prefault({}),
  exclude: audienceExclude.prefault({}),
  limit: z.number().int().min(1).max(1_000_000).nullable().default(null),
  order: z.enum(AUDIENCE_ORDERS).default('oldest_first'),
  /**
   * Take the chosen sources in full, ignoring the recently-messaged skip, then fill up to `limit`
   * from all other leads with the skip applied (the owner, 26 Sep).
   */
  topUp: z.boolean().default(false),
});
export type AudienceDefinition = z.infer<typeof audienceDefinition>;
export type AudienceDefinitionInput = z.input<typeof audienceDefinition>;

export const previewBody = z.object({ audience: audienceDefinition });

export const advisoryDto = z.object({
  code: z.enum(AUDIENCE_ADVISORY_CODES),
  count: z.number(),
  days: z.number().nullable().optional(),
  webinarTag: z.string().nullable().optional(),
  message: z.string(),
  excludedNow: z.boolean(),
});

export const audiencePreviewDto = z.object({
  total: z.number(),
  selected: z.number(),
  countIsExact: z.boolean(),
  order: z.enum(AUDIENCE_ORDERS),
  limit: z.number().nullable(),
  advisories: z.array(advisoryDto),
  breakdown: z.object({
    byLeadSource: z.array(z.object({
      value: z.string(),
      count: z.number().describe('How many of this audience come from this data set'),
      available: z.number().optional().describe('With per-data-set numbers: how many the data set can supply, whatever number was asked for'),
    })),
    byRecency: z.array(z.object({ bucket: z.string(), count: z.number() })),
    alreadyRegisteredForWebinar: z.number(),
    removedBySafetyRules: z.object({ suppressed: z.number(), noMobile: z.number(), deleted: z.number() }),
  }),
  topUp: z.object({
    fromSources: z.number().describe('Taken from the chosen sources, whenever they were last messaged'),
    fromTopUp: z.number().describe('Added from all other leads, with the skip applied'),
    topUpAvailable: z.number(),
  }).nullable().default(null),
  tookMs: z.number(),
});
export type AudiencePreviewDto = z.infer<typeof audiencePreviewDto>;

export const leadSourcesQuery = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export const leadSourceDto = z.object({ value: z.string(), count: z.number(), primaryCount: z.number() });
export const leadSourcesDto = z.object({ data: z.array(leadSourceDto), countIsExact: z.boolean() });
