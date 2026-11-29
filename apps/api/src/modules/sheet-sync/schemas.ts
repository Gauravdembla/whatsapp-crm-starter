import { z } from 'zod';
import { JOB_STATUSES } from '@aoe/shared';

/** senders: the day's WABA numbers per batch and their quality rating (Setup WA.Team Campaigns + WABA Using). */
export const SHEET_SOURCE_KINDS = ['history', 'suppressions', 'payments', 'senders'] as const;
export const SHEET_SYNC_KEY = 'sheet_sync';
export const SHEET_SYNC_AUTO_KEY = 'sheet_sync_auto';
/** the owner (13 Oct 2026): these sync by themselves every hour; the campaign-dates sheets (4.6M rows) stay on demand. */
export const AUTO_SYNC_KINDS = ['payments', 'suppressions', 'senders'] as const;
export const AUTO_SYNC_CRON = '5 * * * *';

export const autoSyncDto = z.object({
  enabled: z.boolean(), everyMinutes: z.number(), kinds: z.array(z.enum(SHEET_SOURCE_KINDS)),
  lastRun: z.object({ at: z.string(), queued: z.array(z.string()).describe('Sheet labels queued on this run'), skipped: z.array(z.string()).describe('Sheets left alone because they were already syncing'), error: z.string().nullable() }).nullable(),
});
export const autoSyncBody = z.object({ enabled: z.boolean() });

export const sheetSourceDto = z.object({
  id: z.string().describe('Stable key for this source, used when asking for a sync'),
  kind: z.enum(SHEET_SOURCE_KINDS),
  label: z.string(),
  spreadsheetId: z.string(),
  /** Required for suppressions and payments; a history source reads every dated tab. */
  tab: z.string().nullable(),
  lastSyncedAt: z.date().nullable(),
  lastResult: z.record(z.string(), z.unknown()).nullable(),
});

export const sheetSourceInput = z.object({
  id: z.string().trim().min(1).max(60),
  kind: z.enum(SHEET_SOURCE_KINDS),
  label: z.string().trim().min(1).max(120),
  spreadsheetId: z.string().trim().min(10).max(200),
  tab: z.string().trim().min(1).max(120).nullable().default(null),
});

export const putSourcesBody = z.object({ sources: z.array(sheetSourceInput).max(20) });
export const sourcesResponse = z.object({ sources: z.array(sheetSourceDto) });

export const runSyncBody = z.object({
  /** One source, or every configured source in order. */
  sourceId: z.string().trim().min(1).max(60).optional(),
  tabs: z.array(z.string().trim().min(1).max(120)).min(1).max(200).optional()
    .describe('Only these dated tabs of a campaign-dates sheet (needs sourceId). Omit to read every dated tab.'),
});
export const runSyncResponse = z.object({
  jobId: z.string().uuid(),
  sources: z.array(z.string()).describe('The source ids this run will read, in order'),
});

export const syncJobDto = z.object({
  id: z.string().uuid(), status: z.enum(JOB_STATUSES), processed: z.number(), total: z.number().nullable(),
  result: z.record(z.string(), z.unknown()).nullable(), error: z.string().nullable(),
  startedAt: z.date().nullable(), finishedAt: z.date().nullable(), createdAt: z.date(),
});

export const sourceIdParam = z.object({ id: z.string().trim().min(1).max(60) });
export const sourceTabsResponse = z.object({
  tabs: z.array(z.object({
    name: z.string(),
    dated: z.boolean().describe('Named like 26-09-2026 or 02/10/2026 11:00, so its rows are recorded as sent at that day and time'),
    sentAt: z.date().describe('When its rows are recorded as sent: the time in the name, or about 09:30 IST'),
    syncedAt: z.date().nullable().describe('When this tab was last synced into the CRM, if ever'),
  })),
});
export const missingContactsBody = z.object({
  tab: z.string().trim().min(1).max(120),
  dryRun: z.boolean().default(true).describe('Only count; nothing is written'),
});
export const missingContactsResponse = z.object({ jobId: z.string().uuid() });
