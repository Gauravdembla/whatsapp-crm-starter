import { z } from 'zod';

export const wabaNumberDto = z.object({
  number: z.string(), bm: z.string().nullable(), channelName: z.string().nullable(), platform: z.string(),
  quality: z.string().nullable().describe('Live from Meta when checked, else the sheet'), qualitySource: z.enum(['meta', 'sheet']).nullable(),
  status: z.string().nullable(), bmLimit: z.string().nullable(), nameStatus: z.string().nullable(),
  liveCheckedAt: z.date().nullable(), liveError: z.string().nullable(), excludedReason: z.string().nullable(),
});
const bmSummary = z.object({ bm: z.string(), numbers: z.number(), usable: z.number(), green: z.number(), yellow: z.number(), red: z.number(), bmLimit: z.string().nullable(), live: z.boolean(), dailyCap: z.number().nullable() });
export const wabaListDto = z.object({
  lastRun: z.object({ checkedAt: z.string(), numbers: z.number(), bms: z.record(z.string(), z.object({ numbers: z.number(), live: z.number(), failed: z.number(), token: z.boolean() })), errors: z.array(z.string()) }).nullable(),
  bms: z.array(bmSummary), data: z.array(wabaNumberDto),
});
export const wabaListQuery = z.object({ bm: z.string().trim().max(40).optional() });
