import { z } from 'zod';

export const PLAN_STATUSES = ['building', 'ready', 'failed', 'used', 'discarded'] as const;
/** fill: a rested set taken only because the better sets ran out before the day was full (13 Oct 2026). */
export const DATA_TIERS = ['rule', 'proven', 'sales', 'test', 'rest', 'fill', 'manual'] as const;
export const RULE_KINDS = ['data', 'waba'] as const;
export const RULE_ACTIONS = ['never', 'always', 'max', 'batches'] as const;

const ddmmyyyy = /^\d{4}-\d{2}-\d{2}$/;

export const planSettings = z.object({
  targetDate: z.string().regex(ddmmyyyy).describe('Webinar date, YYYY-MM-DD'),
  webinarTime: z.string().trim().min(1).max(20).default('11 AM'),
  total: z.number().int().min(1000).max(500_000).default(100_000),
  /** 7, not 20 (13 Oct 2026): the sets that sell were resting for 20 days and the planner was left with sets that register but do not sell. */
  skipDays: z.number().int().min(0).max(365).default(7),
  testSize: z.number().int().min(0).max(10_000).default(1000),
  /** People kept for tests of untried sets each day, before the proven sets fill the day (the owner, 13 Oct 2026). */
  testBudget: z.number().int().min(0).max(100_000).default(5000),
  batchSize: z.number().int().min(100).max(10_000).default(1000),
  /**
   * Warm people first (the owner, 24 Oct 2026): pressed Yes in the last N days or attended a webinar in the last M days, 0 = off.
   * They were messaged recently by nature, so they get their own rest (`warmRestDays`), and `warmShare` % of them is taken,
   * so two days can split them (the second day's 1-day rest leaves out whoever the first day took).
   */
  warmYesDays: z.number().int().min(0).max(365).default(0),
  warmAttendedDays: z.number().int().min(0).max(3650).default(0),
  warmShare: z.number().int().min(1).max(100).default(100),
  warmRestDays: z.number().int().min(0).max(30).default(1),
});
export type PlanSettings = z.infer<typeof planSettings>;

/** The automatic daily plan (04:30 IST): the same knobs as Plan a run, without the date, which is the day's. */
export const autoPlanSettings = planSettings.omit({ targetDate: true }).extend({ enabled: z.boolean().default(true) });
export type AutoPlanSettings = z.infer<typeof autoPlanSettings>;
export const autoPlanDto = z.object({
  settings: autoPlanSettings, time: z.string().describe('HH:MM IST'),
  lastRun: z.object({ at: z.string(), sheetTab: z.string(), planId: z.string().nullable(), skipped: z.string().nullable(), error: z.string().nullable(), removed: z.number().optional().describe('Unused automatic plans from earlier days removed on this run'), note: z.string().nullable().optional().describe('Where the webinar date and time came from') }).nullable(),
});

export const dataStats = z.object({
  contacts: z.number(), payers: z.number(), payersPer1000: z.number().nullable(), revenue90: z.number(),
  sent: z.number(), registered: z.number(), regPer1000: z.number().nullable(), lastUsed: z.string().nullable(),
  /** the owner (13 Oct 2026): sales first. Sent in the last 60 days and how many of those bought within 7 days. */
  sent60: z.number().default(0), sales60: z.number().default(0), salesPer1000Sent: z.number().nullable().default(null),
});
export const dataRow = z.object({
  source: z.string(), label: z.string(), available: z.number(), suggested: z.number(), take: z.number().int().min(0),
  use: z.boolean(), tier: z.enum(DATA_TIERS), reason: z.string(), stats: dataStats, note: z.string().max(500).nullable(),
});
export type DataRow = z.infer<typeof dataRow>;

export const wabaRow = z.object({
  number: z.string(), bm: z.string().nullable(), limit: z.string().nullable(), platform: z.string().nullable(), rating: z.string().nullable(),
  ratingSource: z.enum(['meta', 'sheet', 'history']).nullable().describe('Where the rating came from: Meta live, the WABA Details sheet, or the last send'),
  lastUsed: z.string().nullable(), daysUsed14: z.number(), delivered: z.number().nullable(), read: z.number().nullable(),
  suggested: z.number(), batches: z.number().int().min(0).max(20), use: z.boolean(), spare: z.boolean(), reason: z.string(),
  note: z.string().max(500).nullable(),
});
export type WabaRow = z.infer<typeof wabaRow>;

export const planDto = z.object({
  id: z.string().uuid(), targetDate: z.string(), sheetTab: z.string(), status: z.enum(PLAN_STATUSES), settings: planSettings,
  dataRows: z.array(dataRow), wabaRows: z.array(wabaRow),
  facts: z.object({ registrationsSince: z.string().nullable(), runsCounted: z.number(), wabaPool: z.number(), batchesNeeded: z.number(),
    wabaCarries: z.number().describe('Batches the picked numbers carry'), peopleCut: z.number().describe('People left out of the plan because the rested numbers carry fewer batches than asked'), wabaError: z.string().nullable(), registrationsError: z.string().nullable(),
    wabaLiveAt: z.string().nullable(), wabaLiveError: z.string().nullable(), wabaHistoryNote: z.string().nullable(),
    wabaBuilding: z.boolean().describe('The numbers are being picked again in the background; the page polls'), wabaBuiltAt: z.string().nullable(),
    wabaSheet: z.object({ at: z.string(), written: z.number(), cleared: z.number().optional(), error: z.string().nullable() }).describe('Last write of the numbers to the WABA Using tab') }).partial(),
  error: z.string().nullable(), jobId: z.string().uuid().nullable(), runId: z.string().uuid().nullable(),
  createdAt: z.date(), updatedAt: z.date(), usedAt: z.date().nullable(),
});
export const planListDto = z.object({ data: z.array(planDto.pick({ id: true, targetDate: true, sheetTab: true, status: true, runId: true, createdAt: true, usedAt: true })) });

export const planEditBody = z.object({
  dataRows: z.array(z.object({ source: z.string().min(1).max(200), take: z.number().int().min(0).max(500_000), use: z.boolean(), note: z.string().trim().max(500).nullable().optional() })).max(3000).optional(),
  wabaRows: z.array(z.object({ number: z.string().min(5).max(20), batches: z.number().int().min(0).max(20), use: z.boolean(), note: z.string().trim().max(500).nullable().optional() })).max(1000).optional(),
}).refine((b) => b.dataRows || b.wabaRows, { message: 'Nothing to save' });

export const useResponse = z.object({ runId: z.string().uuid(), jobId: z.string().nullable() });

export const ruleDto = z.object({
  id: z.string().uuid(), kind: z.enum(RULE_KINDS), target: z.string(), label: z.string(), action: z.enum(RULE_ACTIONS),
  value: z.number().nullable(), note: z.string().nullable(), until: z.string().nullable(), createdAt: z.date(),
});
export const ruleBody = z.object({
  kind: z.enum(RULE_KINDS), target: z.string().trim().min(1).max(200), action: z.enum(RULE_ACTIONS),
  value: z.number().int().min(0).max(500_000).nullable().optional(), note: z.string().trim().max(500).nullable().optional(),
  /** YYYY-MM-DD: the rule applies to webinars before this date only. */
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-01-07').nullable().optional(),
}).refine((b) => (b.kind === 'data' ? b.action !== 'batches' : b.action === 'never' || b.action === 'batches'), { message: 'Data sets take never, always or max; WABA numbers take never or batches' })
  .refine((b) => !(b.action === 'max' || b.action === 'batches') || typeof b.value === 'number', { message: 'Give the number for max or batches' });
export type RuleBody = z.infer<typeof ruleBody>;
