import { z } from 'zod';
import { CAMPAIGN_STATUSES, CAMPAIGN_AUDIENCE_TYPES, RECIPIENT_STATUSES } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';
import { audienceDefinition } from '../audience/schemas.js';

export const headerParamSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string().min(1).max(60) }),
  z.object({ kind: z.enum(['image', 'video', 'document']), link: z.string().url().optional(), mediaId: z.string().optional(), filename: z.string().max(200).optional() })
    .refine((h) => !!h.link || !!h.mediaId, { message: 'link or mediaId is required' }),
]);
export const buttonParamSchema = z.object({ index: z.number().int().min(0).max(9), value: z.string().min(1).max(1024) });
export const bodyParamsSchema = z.union([z.array(z.string().max(1024)), z.record(z.string(), z.string().max(1024))]);

export const audienceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('batch'), batchId: z.string().uuid() }),
  z.object({ type: z.literal('contact_ids'), contactIds: z.array(z.string().uuid()).min(1).max(100_000) }),
  z.object({ type: z.literal('phones'), phones: z.array(z.object({ phone: z.string().min(6), name: z.string().max(200).optional(), email: z.string().max(200).optional() })).min(1).max(50_000) }),
  z.object({ type: z.literal('parent_failed'), parentCampaignId: z.string().uuid(), errorCodes: z.array(z.number().int()).optional() }),
  z.object({ type: z.literal('all_fresh'), count: z.number().int().min(1).max(500_000) }),
  z.object({ type: z.literal('filter'), filter: z.record(z.string(), z.unknown()) }),
  z.object({ type: z.literal('audience'), audience: audienceDefinition }),
]);
export type Audience = z.infer<typeof audienceSchema>;

const paramsFields = {
  bodyParams: bodyParamsSchema.default([]),
  headerParam: headerParamSchema.nullable().optional(),
  buttonParams: z.array(buttonParamSchema).default([]),
};
const scheduleFields = {
  scheduleType: z.enum(['immediate', 'scheduled']).default('immediate'),
  scheduledAt: z.coerce.date().nullable().optional(),
};

export const createCampaignBody = z.object({
  name: z.string().min(1).max(200),
  connectionId: z.string().uuid().optional(), connectionName: z.string().optional(),
  templateId: z.string().uuid().optional(), templateName: z.string().optional(), templateLanguage: z.string().optional(),
  ...paramsFields, ...scheduleFields,
  audience: audienceSchema.optional(), batchLabel: z.string().optional(),
  submit: z.boolean().default(false),
});
export type CreateCampaignBody = z.infer<typeof createCampaignBody>;

export const patchCampaignBody = z.object({
  name: z.string().min(1).max(200).optional(), templateId: z.string().uuid().optional(),
  bodyParams: bodyParamsSchema.optional(), headerParam: headerParamSchema.nullable().optional(), buttonParams: z.array(buttonParamSchema).optional(),
  scheduleType: z.enum(['immediate', 'scheduled']).optional(), scheduledAt: z.coerce.date().nullable().optional(),
  audience: audienceSchema.optional(),
});
export type PatchCampaignBody = z.infer<typeof patchCampaignBody>;

export const statsDto = z.object({
  total: z.number(), queued: z.number(), sending: z.number(), sent: z.number(), delivered: z.number(), read: z.number(),
  failed: z.number(), skipped: z.number(), cancelled: z.number(), firstSentAt: z.date().nullable(), lastEventAt: z.date().nullable(),
});
export const campaignDto = z.object({
  id: z.string().uuid(), name: z.string(), connectionId: z.string().uuid(), connectionName: z.string().nullable(),
  templateId: z.string().uuid().nullable(), templateName: z.string().nullable(), templateLanguage: z.string().nullable(),
  bodyParams: z.unknown(), headerParam: z.record(z.string(), z.unknown()).nullable(), buttonParams: z.array(z.unknown()),
  audienceType: z.enum(CAMPAIGN_AUDIENCE_TYPES), audienceRef: z.record(z.string(), z.unknown()),
  scheduleType: z.string(), scheduledAt: z.date().nullable(), status: z.enum(CAMPAIGN_STATUSES), pauseReason: z.string().nullable(),
  parentCampaignId: z.string().uuid().nullable(), batchId: z.string().uuid().nullable(), source: z.string(), createdBy: z.string().uuid().nullable(),
  createdAt: z.date(), updatedAt: z.date(), startedAt: z.date().nullable(), completedAt: z.date().nullable(), cancelledAt: z.date().nullable(),
  stats: statsDto,
});
export type CampaignDto = z.infer<typeof campaignDto>;

export const listCampaignsQuery = pageQuery.extend({
  status: z.enum(CAMPAIGN_STATUSES).optional(), connectionId: z.string().uuid().optional(), q: z.string().optional(),
});
export const recipientDto = z.object({
  id: z.number(), campaignId: z.string().uuid(), contactId: z.string().uuid().nullable(), phoneE164: z.string(), name: z.string().nullable(), email: z.string().nullable(),
  status: z.enum(RECIPIENT_STATUSES), attempts: z.number(), wamid: z.string().nullable(), errorCode: z.number().nullable(), errorTitle: z.string().nullable(),
  errorDetail: z.string().nullable(), sentAt: z.date().nullable(), deliveredAt: z.date().nullable(), readAt: z.date().nullable(), failedAt: z.date().nullable(), createdAt: z.date(),
});
export const recipientsQuery = pageQuery.extend({ status: z.enum(RECIPIENT_STATUSES).optional(), error_code: z.coerce.number().int().optional() });
export const errorSummaryDto = z.array(z.object({ errorCode: z.number().nullable(), errorTitle: z.string().nullable(), count: z.number(), sample: z.string().nullable() }));

export const sampleContext = z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(), cf: z.record(z.string(), z.unknown()).optional(), batchLabel: z.string().optional() });
export const previewBody = z.object({ sample: sampleContext.optional() });
export const previewDto = z.object({ header: z.string().nullable(), headerFormat: z.string(), body: z.string().nullable(), footer: z.string().nullable(), buttons: z.array(z.object({ index: z.number(), type: z.string(), text: z.string().nullable(), value: z.string().nullable() })), message: z.unknown() });
export const testSendBody = z.object({ phone: z.string().min(6), sample: sampleContext.optional() });
export const resendFailedBody = z.object({ errorCodes: z.array(z.number().int()).optional(), name: z.string().max(200).optional() });
export const idParam = z.object({ id: z.string().uuid() });
