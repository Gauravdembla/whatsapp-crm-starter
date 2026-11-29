import { z } from 'zod';
import { BATCH_RUN_STATUSES, BATCH_STATUSES } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';
import { bodyParamsSchema, buttonParamSchema, headerParamSchema } from '../campaigns/schemas.js';
import { audienceDefinition } from '../audience/schemas.js';
import { EXPORT_STATES } from './export-state.js';

/** `count` is the legacy shape and means `{ include: { allFresh: true }, limit: count }`. */
export const createRunBody = z.object({
  count: z.number().int().min(1).max(1_000_000).optional(),
  audience: audienceDefinition.optional(),
  batchSize: z.number().int().min(1).max(100_000),
  labelPrefix: z.string().max(60).optional(), labelSuffix: z.string().max(60).optional(),
  labelEnd: z.string().trim().max(30).regex(/^[A-Za-z0-9_-]*$/, 'Use letters, digits, - or _').optional().describe('Last part of every batch name; AOEWEB when left out, empty for none'),
  /** The Google Sheet tab the run is written to, e.g. "28-09-2026 - 11 AM"; defaults to the label suffix (the date). */
  sheetTab: z.string().trim().min(1).max(100).regex(/^[^\\/?*[\]:]+$/, 'A tab name cannot contain / \\ ? * [ ] :').optional(),
  exportTarget: z.enum(['none', 'csv', 'sheet']).default('none'),
});
export const batchDto = z.object({
  id: z.string().uuid(), runId: z.string().uuid(), seq: z.number(), label: z.string(), memberCount: z.number(),
  connectionId: z.string().uuid().nullable(), connectionName: z.string().nullable().optional(), campaignId: z.string().uuid().nullable(),
  status: z.enum(BATCH_STATUSES), createdAt: z.date(),
  tmcUploadedAt: z.date().nullable().optional(), tmcRows: z.number().nullable().optional(), tmcSkipped: z.number().nullable().optional(), tmcError: z.string().nullable().optional(),
  tmcDeleted: z.number().nullable().optional(), tmcClearedAt: z.date().nullable().optional(),
});
export const runDto = z.object({
  id: z.string().uuid(), kind: z.string(), requestedCount: z.number().nullable(), batchSize: z.number(), labelPrefix: z.string().nullable(), labelSuffix: z.string().nullable(),
  runLabel: z.string().nullable(), status: z.enum(BATCH_RUN_STATUSES), exportTarget: z.string(), sheetTab: z.string().nullable(), reservedCount: z.number(), jobId: z.string().nullable(), error: z.string().nullable(),
  createdBy: z.string().uuid().nullable(), createdAt: z.date(), completedAt: z.date().nullable(),
  audience: audienceDefinition.nullable(),
  exportState: z.enum(EXPORT_STATES), sheetUrl: z.string().nullable(),
});
export const runDetailDto = runDto.extend({
  batches: z.array(batchDto),
  progress: z.object({ requested: z.number().nullable(), reserved: z.number(), percent: z.number(), batchCount: z.number() }),
});
export const allocateBody = z.object({
  strategy: z.enum(['round_robin', 'manual']).default('round_robin'),
  assignments: z.array(z.object({ batchId: z.string().uuid(), connectionId: z.string().uuid() })).optional(),
  connectionIds: z.array(z.string().uuid()).optional(),
});
export const createCampaignsBody = z.object({
  templateName: z.string().min(1), templateLanguage: z.string().optional(),
  bodyParams: bodyParamsSchema.default([]), headerParam: headerParamSchema.nullable().optional(), buttonParams: z.array(buttonParamSchema).default([]),
  scheduleType: z.enum(['immediate', 'scheduled']).default('immediate'), scheduledAt: z.coerce.date().nullable().optional(),
});
export const listBatchesQuery = pageQuery.extend({ status: z.enum(BATCH_STATUSES).optional(), q: z.string().optional(), runId: z.string().uuid().optional() });
export const freshCountDto = z.object({ estimate: z.number(), exact: z.boolean() });
export const idParam = z.object({ id: z.string().uuid() });

export const exportRunBody = z.object({
  target: z.enum(['csv', 'sheet']),
  spreadsheetId: z.string().max(200).optional(),
  tab: z.string().max(100).optional(),
});
