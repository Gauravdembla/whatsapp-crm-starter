import { z } from 'zod';
import { CONTACT_LIFECYCLES, CUSTOM_FIELD_TYPES } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';

export const CORE_TARGETS = ['name', 'email', 'phone', 'whatsapp', 'lifecycle', 'tags'] as const;
export type CoreTarget = (typeof CORE_TARGETS)[number];
/** `cf.<key>` maps to an existing definition; `cf:new:<label>:<type>` creates one when the mapping is saved. */
export const TARGET_RE = /^(name|email|phone|whatsapp|lifecycle|tags|cf\.[A-Za-z0-9_]+|cf:new:[^:]{1,120}:(string|number|boolean|date|datetime))$/;

/** `reading` (a sheet tab is being read), `checking`/`checked` (every row staged with its outcome) are the sheet import's extra steps. */
export const IMPORT_STATUSES = ['reading', 'uploaded', 'mapped', 'checking', 'checked', 'queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export const IMPORT_SOURCE_KINDS = ['csv', 'sheet', 'paste'] as const;
/** The CSV snapshot of a sheet tab carries the Google row number in this reserved column. */
export const SHEET_ROW_HEADER = '__sheet_row';
/** What the check found for a row; only `insert` rows are written by apply. */
export const STAGED_OUTCOMES = ['insert', 'update', 'existing', 'customer', 'suppressed', 'duplicate_in_sheet', 'invalid_phone', 'invalid_email', 'missing_identity', 'invalid_whatsapp', 'invalid_lifecycle', 'invalid_value', 'name_special_chars', 'mobile_special_chars', 'mobile_length', 'mobile_invalid', 'conflict'] as const;
export const SAMPLE_PASTE_ROWS = 20;
/** Download groups: the clean list (rows that stay) and everything removed, with its reason. */
export const STAGED_GROUPS = ['clean', 'removed'] as const;
export type StagedGroup = (typeof STAGED_GROUPS)[number];
export const CLEAN_OUTCOMES: readonly StagedOutcome[] = ['insert', 'update', 'existing'];
export type StagedOutcome = (typeof STAGED_OUTCOMES)[number];
export const ON_CONFLICT = ['update', 'skip', 'error'] as const;
export const MATCH_BY = ['phone', 'email'] as const;

export const mappingSchema = z.record(z.string().min(1).max(200), z.string().regex(TARGET_RE).nullable())
  .refine(m => Object.keys(m).length > 0, { message: 'mapping must not be empty' })
  .refine(m => !m[SHEET_ROW_HEADER], { message: `"${SHEET_ROW_HEADER}" is the sheet row number and cannot be imported` });
export type Mapping = Record<string, string | null>;
/** Fixed values, e.g. `{ "cf.primary_lead_source": "LYF-WHL-DB" }`, for fields the sheet does not carry. */
export const constantsSchema = z.record(z.string().regex(TARGET_RE), z.string().trim().min(1).max(500));
export type Constants = Record<string, string>;

export const importOptions = z.object({
  lifecycle: z.enum(CONTACT_LIFECYCLES).default('lead'),
  onConflict: z.enum(ON_CONFLICT).default('update'),
  matchBy: z.array(z.enum(MATCH_BY)).min(1).max(2).default(['phone', 'email']),
  tags: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  defaultCountry: z.string().length(2).toUpperCase().default('IN'),
  skipSuppressed: z.boolean().default(true),
  /** A matched contact who is a customer is never changed (their values win). */
  skipCustomers: z.boolean().default(false),
  /** the owner's sheet rule: a name with anything but letters, spaces and periods is set aside. */
  skipNameSpecialChars: z.boolean().default(false),
  /** the owner's Data Cleaner rules (see cleaner.ts): the mobile is the identity; an email never matches, never dedupes and never unsubscribes. */
  cleanerRules: z.boolean().default(false),
});
export type ImportOptions = z.infer<typeof importOptions>;

export const putMappingBody = z.object({ mapping: mappingSchema, options: importOptions.prefault({}), constants: constantsSchema.default({}) });
export type PutMappingInput = z.infer<typeof putMappingBody>;

export const rowError = z.object({ row: z.number(), code: z.string(), message: z.string() });
export const mappingResult = z.object({ checked: z.number(), valid: z.number(), invalid: z.array(rowError), mapping: mappingSchema, options: importOptions, constants: constantsSchema });

export const importDto = z.object({
  id: z.string().uuid(), status: z.enum(IMPORT_STATUSES), originalFilename: z.string().nullable(), sizeBytes: z.number().nullable(),
  rowCountEstimate: z.number().nullable(), delimiter: z.string(), headers: z.array(z.string()), sampleRows: z.array(z.record(z.string(), z.string())),
  suggestedMapping: mappingSchema.nullable(), mapping: mappingSchema.nullable(), options: importOptions.nullable(), constants: constantsSchema.nullable(),
  jobId: z.string().uuid().nullable(), inserted: z.number(), updated: z.number(), skipped: z.number(), errored: z.number(), error: z.string().nullable(),
  createdBy: z.string().uuid().nullable(), createdAt: z.date(), finishedAt: z.date().nullable(),
  sourceKind: z.enum(IMPORT_SOURCE_KINDS), sheetSourceId: z.string().uuid().nullable(), sheetTab: z.string().nullable(),
  headerRow: z.number().nullable(), fromRow: z.number().nullable(), toRow: z.number().nullable(), autoApply: z.boolean(),
  checkedAt: z.date().nullable(), checkCounts: z.record(z.string(), z.number()).nullable(),
});
export const checkAccepted = z.object({ jobId: z.string().uuid(), importId: z.string().uuid() });
export const stagedRowDto = z.object({
  rowNumber: z.number(), sheetRow: z.number().nullable(), name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(),
  outcome: z.enum(STAGED_OUTCOMES), reason: z.string().nullable(), contactId: z.string().uuid().nullable(), raw: z.record(z.string(), z.string()),
});
export const listStagedQuery = pageQuery.extend({ outcome: z.enum([...STAGED_OUTCOMES, ...STAGED_GROUPS]).optional().describe('One outcome, or clean (insert, update, existing) / removed (everything else)') });
export const stagedCsvQuery = z.object({ outcome: z.enum([...STAGED_OUTCOMES, ...STAGED_GROUPS]).optional() });
export const pasteBody = z.object({
  text: z.string().min(1).max(60 * 1024 * 1024).describe('Rows as copied from Google Sheets or Excel (tab separated) or CSV text, header row included'),
  leadSource: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(200).optional(),
});
export type ImportDto = z.infer<typeof importDto>;

export const listImportsQuery = pageQuery.extend({ sourceKind: z.enum(IMPORT_SOURCE_KINDS).optional().describe('paste = Data Cleaner runs') });
export const importIdParam = z.object({ id: z.string().uuid() });
export const applyAccepted = z.object({ jobId: z.string().uuid(), importId: z.string().uuid() });
export const customFieldTypeSchema = z.enum(CUSTOM_FIELD_TYPES);
