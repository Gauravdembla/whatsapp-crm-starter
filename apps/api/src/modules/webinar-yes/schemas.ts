import { z } from 'zod';

export const yesReportQuery = z.object({
  tag: z.string().trim().max(120).optional().describe('Webinar tag; the most recent one when left out'),
  all: z.stringbool().optional().describe('Include people already in the sheet'),
});

const lastRun = z.object({
  at: z.string(), ok: z.boolean(), error: z.string().nullable(),
  tags: z.array(z.unknown()),
  delivery: z.object({ sent: z.number(), failed: z.number() }).nullable().optional().describe('What the last check sent to the webhook (send mode)'),
}).nullable();

export const yesReportResponse = z.object({
  mode: z.enum(['report', 'send']),
  webhookSet: z.boolean(),
  lastRun,
  tags: z.array(z.object({ tag: z.string(), pressed: z.number(), inSheet: z.number(), missing: z.number(), sent: z.number(), failed: z.number(), lastPress: z.date() })),
  tag: z.string().nullable(),
  rows: z.array(z.object({
    id: z.string().uuid(), mobile: z.string(), name: z.string().nullable(), email: z.string().nullable(), button: z.string(), pressedAt: z.date(),
    status: z.enum(['in_sheet', 'missing', 'sent', 'failed']), unsubscribed: z.boolean(), firstMissingAt: z.date().nullable(), sentAt: z.date().nullable(),
    attempts: z.number(), lastError: z.string().nullable(), responseStatus: z.number().nullable(),
    wabaNumber: z.string().nullable().describe('The WABA number that received the press'),
  })),
});

export const yesSettingsDto = z.object({
  enabled: z.boolean(), mode: z.enum(['report', 'send']), spreadsheetId: z.string(), leadsTab: z.string(), currentTab: z.string(), futureTab: z.string(),
  webhookUrl: z.string().nullable(),
});

export const yesSettingsBody = z.object({
  enabled: z.boolean().optional(),
  mode: z.enum(['report', 'send']).optional(),
  webhookUrl: z.string().trim().url().max(500).refine((u) => u.startsWith('https://'), { message: 'The webhook address must start with https://' }).nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' });

export const yesSendBody = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500).optional().describe('Rows to send now; all confirmed missing people when left out'),
});
export const yesSendResponse = z.object({ sent: z.number(), failed: z.number() });
