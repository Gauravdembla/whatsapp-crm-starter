import { z } from 'zod';

export const senderLogQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('First campaign day (IST), YYYY-MM-DD'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Last campaign day (IST), inclusive'),
});

export const senderLogRow = z.object({
  id: z.string().uuid(),
  campaignDate: z.string(),
  campaignAt: z.date().nullable(),
  batchId: z.string(),
  campaignName: z.string().nullable(),
  wabaNumber: z.string(),
  connectionId: z.string().uuid().nullable(),
  connectionName: z.string().nullable().describe('The CRM sender this number matched, if any'),
  templateName: z.string().nullable(),
  externalCampaignId: z.string().nullable(),
  campaignStatus: z.string().nullable(),
  qualityRating: z.string().nullable().describe('WABA Status from the sheet when the batch was first synced'),
  messagingLimit: z.string().nullable().describe('Limit from the WABA Using tab when the batch was first synced'),
  crmQualityRating: z.string().nullable().describe("The CRM's own rating for that sender at the same moment"),
  numberMessages: z.number().describe("Messages this WABA number sent that day (all its batches), from WhatsApp delivery data"),
  numberDelivered: z.number(),
  numberRead: z.number(),
  numberFailed: z.number(),
  qualityCapturedAt: z.date().nullable(),
});

export const senderLogResponse = z.object({ rows: z.array(senderLogRow) });
