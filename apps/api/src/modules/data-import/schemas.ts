import { z } from 'zod';
import { pageQuery } from '../../lib/pagination.js';
import { constantsSchema, importDto, importOptions, mappingSchema } from '../imports/schemas.js';

export const sourceIdParam = z.object({ id: z.string().uuid() });

export const addSourceBody = z.object({
  url: z.string().trim().min(10).max(500).describe('The sheet link as copied from the browser, or just its id'),
  label: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).optional(),
});
export const patchSourceBody = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  clearSavedMapping: z.boolean().optional(),
});

export const sourceDto = z.object({
  id: z.string().uuid(), label: z.string(), title: z.string().nullable(), spreadsheetId: z.string(), url: z.string().nullable(), notes: z.string().nullable(),
  tabCount: z.number().nullable(), hasSavedMapping: z.boolean(), savedMapping: mappingSchema.nullable(), savedOptions: importOptions.nullable(), savedConstants: constantsSchema.nullable(),
  lastUsedAt: z.date().nullable(), lastImportAt: z.date().nullable(), createdAt: z.date(),
});
export const listSourcesQuery = pageQuery.extend({ q: z.string().trim().max(200).optional() });

/** `z.coerce.boolean()` would read "false" as true; stringbool reads the words. */
export const tabsQuery = z.object({ refresh: z.stringbool().default(false) });
export const tabDto = z.object({
  tab: z.string(),
  gridRows: z.number().describe('The tab\'s grid size from Google, an upper bound on its rows'),
  headerRow: z.number().nullable(), lastRow: z.number().describe('The last sheet row an import took; 0 when never imported'),
  lastImportAt: z.date().nullable(), lastImportJobId: z.string().uuid().nullable(),
  /** An import of this tab that is still reading, waiting for a mapping, checking or running. */
  activeImportId: z.string().uuid().nullable(),
  activeImportStatus: z.string().nullable(),
});
export const tabsResponse = z.object({ tabs: z.array(tabDto), cachedAt: z.date().nullable(), clientEmail: z.string().nullable() });

const queueItem = z.object({ sourceId: z.string().uuid(), tab: z.string().trim().min(1).max(200), startRow: z.number().int().min(1).optional(), headerRow: z.number().int().min(1).optional() });
export const queueBody = z.object({
  items: z.array(queueItem).max(500).default([]),
  /** Whole sheets: every tab of each, after the tab's row log. */
  sourceIds: z.array(z.string().uuid()).max(200).default([]),
  /** Import as soon as the check finds no conflicts, without waiting for a person. */
  autoApply: z.boolean().default(false),
}).refine((b) => b.items.length || b.sourceIds.length, { message: 'Pick at least one tab or sheet' });
export const queueResponse = z.object({
  queued: z.array(z.object({ importId: z.string().uuid(), sourceId: z.string().uuid(), tab: z.string() })),
  skipped: z.array(z.object({ sourceId: z.string().uuid(), tab: z.string(), reason: z.string() })),
});

/** An import as the queue and the wizard see it: the import plus its sheet and where it stands. */
export const sheetImportDto = importDto.extend({
  sourceLabel: z.string().nullable(),
  /** The header differs from the one the tab was last imported with; the saved mapping may not fit. */
  headerChanged: z.boolean(),
  /** How many sheet imports are ahead of this one, while it waits to be read. */
  queuePosition: z.number().nullable(),
});
export const listQueueQuery = pageQuery.extend({ sourceId: z.string().uuid().optional(), active: z.stringbool().optional().describe('true: only imports not yet finished; false: only finished ones') });
export const historyQuery = pageQuery.extend({ tab: z.string().trim().max(200).optional() });
export const importIdParam = z.object({ id: z.string().uuid() });
export const pauseBody = z.object({ paused: z.boolean() });
export const queueStateDto = z.object({ paused: z.boolean(), waiting: z.number(), running: z.number() });
