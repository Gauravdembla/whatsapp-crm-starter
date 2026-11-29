import { z } from 'zod';
import { PROVIDERS, CONNECTION_STATUSES } from '@aoe/shared';

export const connectionDto = z.object({
  id: z.string().uuid(), name: z.string(), provider: z.enum(PROVIDERS), metaAppId: z.string().uuid().nullable(),
  phoneNumberId: z.string(), wabaId: z.string().nullable(), displayPhone: z.string().nullable(), businessManagerId: z.string().nullable(),
  graphVersion: z.string(), apiBaseUrl: z.string().nullable(), hasToken: z.boolean(), tokenLast4: z.string().nullable(), hasCrmApiKey: z.boolean(),
  ratePerSec: z.number(), sendConcurrency: z.number(), dailyLimit: z.number().nullable(),
  messagingTier: z.string().nullable(), qualityRating: z.string().nullable(), nameStatus: z.string().nullable(),
  status: z.enum(CONNECTION_STATUSES), pausedUntil: z.date().nullable(), lastError: z.string().nullable(),
  lastHealthAt: z.date().nullable(), templatesSyncedAt: z.date().nullable(), templatesSyncError: z.string().nullable(), templatesSyncFailedAt: z.date().nullable(), createdAt: z.date(), updatedAt: z.date(),
});
export type ConnectionDto = z.infer<typeof connectionDto>;

/** `q` matches, case-insensitively, on the sender name, its phone number id and its WABA id. */
export const listConnectionsQuery = z.object({ provider: z.enum(PROVIDERS).optional(), q: z.string().trim().max(200).optional() });

/** Window for the usage counters; `lastUsedAt` itself is always all-time. */
export const connectionUsageQuery = z.object({ since: z.coerce.date().optional() });

export const connectionUsageDto = z.object({
  connectionId: z.string().uuid(), name: z.string(), provider: z.enum(PROVIDERS), status: z.enum(CONNECTION_STATUSES),
  campaignCount: z.number().int(), lastUsedAt: z.date().nullable(), lastCampaignId: z.string().uuid().nullable(), lastCampaignName: z.string().nullable(),
  messagesSent: z.number().int(), messagesFailed: z.number().int(), daysSinceLastUse: z.number().int().nullable(),
});
export type ConnectionUsageDto = z.infer<typeof connectionUsageDto>;

export const createConnectionBody = z.object({
  name: z.string().min(1).max(100), provider: z.enum(PROVIDERS).default('meta_cloud'), metaAppId: z.string().uuid().nullable().optional(),
  phoneNumberId: z.string().min(1), wabaId: z.string().min(1).nullable().optional(), businessManagerId: z.string().nullable().optional(),
  graphVersion: z.string().regex(/^v\d+\.\d+$/).optional(), apiBaseUrl: z.string().url().nullable().optional(),
  accessToken: z.string().min(10), crmApiKey: z.string().nullable().optional(),
  ratePerSec: z.number().int().min(1).max(80).optional(), sendConcurrency: z.number().int().min(1).max(50).optional(),
  dailyLimit: z.number().int().min(1).nullable().optional(),
});
/** No default on a patch: `.partial()` keeps zod defaults, so a token-only PATCH set wa.team connections to meta_cloud (3 Nov 2026). */
export const patchConnectionBody = createConnectionBody.extend({ provider: z.enum(PROVIDERS) }).partial().extend({ status: z.enum(['active', 'paused']).optional() });

export const templateDto = z.object({
  id: z.string().uuid(), connectionId: z.string().uuid(), metaTemplateId: z.string(), name: z.string(), language: z.string(),
  category: z.string().nullable(), status: z.string(), headerFormat: z.string(), headerText: z.string().nullable(), bodyText: z.string().nullable(),
  footerText: z.string().nullable(), bodyParamCount: z.number(), headerParamCount: z.number(), paramStyle: z.string(),
  buttons: z.array(z.object({ index: z.number(), type: z.string(), text: z.string().optional(), url: z.string().optional(), has_param: z.boolean() })),
  components: z.array(z.unknown()), syncedAt: z.date(),
});
export const idParam = z.object({ id: z.string().uuid() });
