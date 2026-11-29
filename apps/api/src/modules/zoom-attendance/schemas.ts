import { z } from 'zod';

const lastRun = z.object({
  checkedAt: z.string(), ok: z.boolean(), tabs: z.number(), imported: z.number(), unchanged: z.number(), failed: z.number(), left: z.number(), errors: z.array(z.string()),
}).nullable();

const funnel = { registered: z.number(), present: z.number(), showUpPercent: z.number().nullable(), avgMinutes: z.number().nullable(), watched60: z.number(), paid: z.number(), matched: z.number() };

export const webinarRow = z.object({
  id: z.string().uuid(), webinarDate: z.string(), tabTitle: z.string(), zoomId: z.string(), topic: z.string().nullable(), durationMinutes: z.number().nullable(),
  status: z.enum(['synced', 'empty', 'failed']), error: z.string().nullable(), syncedAt: z.date(), ...funnel,
});

export const webinarListDto = z.object({ spreadsheetId: z.string(), lastRun, data: z.array(webinarRow) });

const group = z.object({ value: z.string(), ...funnel });
export const webinarDetailDto = z.object({
  webinar: webinarRow,
  byLeadSource: z.array(group).describe('WABA-<number> rows are WhatsApp registrations through that number'),
  byCampaign: z.array(group).describe('utm_campaign; "(none)" when the row has no UTM'),
});

export const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(400).default(60) });
export const syncResponse = z.object({ jobId: z.string() });
