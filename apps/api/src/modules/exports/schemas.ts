import { z } from 'zod';
import { JOB_STATUSES } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';
import { bulkTarget } from '../bulk/schemas.js';

export const EXPORT_CORE_FIELDS = [
  'id', 'name', 'email', 'phone', 'phoneLegacy', 'whatsapp', 'lifecycle', 'tags', 'waExportCount', 'lastWaExportAt', 'waBatchLabel', 'suppressed', 'createdAt', 'updatedAt',
] as const;
export type ExportCoreField = (typeof EXPORT_CORE_FIELDS)[number];
export const DEFAULT_EXPORT_FIELDS: string[] = ['id', 'name', 'email', 'phone', 'lifecycle', 'tags', 'createdAt'];

export const createExportBody = z.object({
  format: z.literal('csv').default('csv'),
  target: bulkTarget,
  fields: z.array(z.string().min(1).max(120)).min(1).max(100).default(DEFAULT_EXPORT_FIELDS),
});
export type CreateExportInput = z.infer<typeof createExportBody>;

export const exportDto = z.object({
  id: z.string().uuid(), kind: z.string(), status: z.enum(JOB_STATUSES), jobId: z.string().uuid().nullable(), rowCount: z.number().nullable(),
  params: z.record(z.string(), z.unknown()).nullable(), error: z.string().nullable(), filename: z.string(), ready: z.boolean(), expired: z.boolean(),
  createdBy: z.string().uuid().nullable(), createdAt: z.date(), expiresAt: z.date().nullable(),
});
export type ExportDto = z.infer<typeof exportDto>;

export const exportAccepted = z.object({ exportId: z.string().uuid(), jobId: z.string().uuid() });
export const listExportsQuery = pageQuery.extend({ kind: z.string().optional() });
export const exportIdParam = z.object({ id: z.string().uuid() });
