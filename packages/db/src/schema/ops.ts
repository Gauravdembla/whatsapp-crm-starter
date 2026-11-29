import { pgTable, uuid, text, jsonb, integer, bigint, boolean, index, uniqueIndex, primaryKey, char } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, ts, createdAt } from './_common.js';
import { actorType, jobStatus } from './enums.js';
import { users } from './users.js';

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  actorType: actorType('actor_type').notNull(),
  actorId: uuid('actor_id'),
  actorLabel: text('actor_label'),
  action: text('action').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  changes: jsonb('changes').$type<Record<string, unknown> | null>(),
  requestId: text('request_id'),
  ip: text('ip'),
  jobId: uuid('job_id'),
  createdAt: createdAt(),
}, (t) => [
  index('audit_entity_ix').on(t.entityType, t.entityId, sql`${t.createdAt} desc`),
  index('audit_actor_ix').on(t.actorId, sql`${t.createdAt} desc`),
  index('audit_time_ix').on(sql`${t.createdAt} desc`),
]);

export const jobs = pgTable('jobs', {
  id: uuid('id').primaryKey(),
  type: text('type').notNull(),
  status: jobStatus('status').notNull().default('queued'),
  params: jsonb('params').notNull().$type<Record<string, unknown>>(),
  result: jsonb('result').$type<Record<string, unknown> | null>(),
  error: text('error'),
  total: integer('total'),
  processed: integer('processed').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  startedAt: ts('started_at'),
  finishedAt: ts('finished_at'),
}, (t) => [index('jobs_status_ix').on(t.status, sql`${t.createdAt} desc`)]);

/** A Google Sheet leads are imported from; `savedMapping/options/constants` make the next import of any tab one click. */
export const sheetImportSources = pgTable('sheet_import_sources', {
  id: uuid('id').primaryKey(),
  label: text('label').notNull(),
  spreadsheetId: text('spreadsheet_id').notNull().unique(),
  url: text('url'),
  title: text('title'),
  notes: text('notes'),
  savedMapping: jsonb('saved_mapping').$type<Record<string, string | null> | null>(),
  savedOptions: jsonb('saved_options').$type<Record<string, unknown> | null>(),
  savedConstants: jsonb('saved_constants').$type<Record<string, string> | null>(),
  tabsCache: jsonb('tabs_cache').$type<{ title: string; rowCount: number }[] | null>(),
  tabsCachedAt: ts('tabs_cached_at'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
}, (t) => [index('sheet_import_sources_label_ix').on(sql`lower(${t.label})`)]);

export const importJobs = pgTable('import_jobs', {
  id: uuid('id').primaryKey(),
  jobId: uuid('job_id').references(() => jobs.id),
  filePath: text('file_path').notNull(),
  /** 'csv' (an upload) or 'sheet' (a snapshot of a Google Sheet tab's new rows). */
  sourceKind: text('source_kind').notNull().default('csv'),
  sheetSourceId: uuid('sheet_source_id').references(() => sheetImportSources.id, { onDelete: 'set null' }),
  sheetTab: text('sheet_tab'),
  headerRow: integer('header_row'),
  fromRow: integer('from_row'),
  toRow: integer('to_row'),
  constants: jsonb('constants').$type<Record<string, string> | null>(),
  autoApply: boolean('auto_apply').notNull().default(false),
  checkedAt: ts('checked_at'),
  checkCounts: jsonb('check_counts').$type<Record<string, number> | null>(),
  originalFilename: text('original_filename'),
  sizeBytes: bigint('size_bytes', { mode: 'number' }),
  rowCountEstimate: integer('row_count_estimate'),
  headers: text('headers').array().notNull(),
  sampleRows: jsonb('sample_rows').notNull().$type<Record<string, string>[]>(),
  mapping: jsonb('mapping').$type<Record<string, string | null> | null>(),
  options: jsonb('options').$type<Record<string, unknown> | null>(),
  delimiter: text('delimiter').notNull().default(','),
  status: text('status').notNull().default('uploaded'),
  inserted: integer('inserted').notNull().default(0),
  updated: integer('updated').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  errored: integer('errored').notNull().default(0),
  error: text('error'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  finishedAt: ts('finished_at'),
}, (t) => [
  index('import_jobs_created_ix').on(sql`${t.createdAt} desc`, sql`${t.id} desc`),
  index('import_jobs_sheet_ix').on(t.sheetSourceId, t.sheetTab, sql`${t.createdAt} desc`).where(sql`${t.sheetSourceId} is not null`),
]);

/** Where each tab's import got to: the next import starts at `lastRow + 1`. */
export const sheetImportTabs = pgTable('sheet_import_tabs', {
  sourceId: uuid('source_id').notNull().references(() => sheetImportSources.id, { onDelete: 'cascade' }),
  tab: text('tab').notNull(),
  headerRow: integer('header_row').notNull().default(1),
  header: text('header').array().notNull(),
  lastRow: integer('last_row').notNull().default(0),
  lastImportJobId: uuid('last_import_job_id').references(() => importJobs.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.sourceId, t.tab] })]);

/** One row per checked import row and what will happen to it; `row` is the normalised contact so apply needs no second parse. */
export const importStagedRows = pgTable('import_staged_rows', {
  importJobId: uuid('import_job_id').notNull().references(() => importJobs.id, { onDelete: 'cascade' }),
  rowNumber: integer('row_number').notNull(),
  sheetRow: integer('sheet_row'),
  raw: jsonb('raw').notNull().$type<Record<string, unknown>>(),
  row: jsonb('row').$type<Record<string, unknown> | null>(),
  name: text('name'),
  phoneE164: text('phone_e164'),
  email: text('email'),
  outcome: text('outcome').notNull(),
  reason: text('reason'),
  contactId: uuid('contact_id'),
}, (t) => [primaryKey({ columns: [t.importJobId, t.rowNumber] }), index('import_staged_outcome_ix').on(t.importJobId, t.outcome, t.rowNumber)]);

export const importRowErrors = pgTable('import_row_errors', {
  importJobId: uuid('import_job_id').notNull().references(() => importJobs.id, { onDelete: 'cascade' }),
  rowNumber: integer('row_number').notNull(),
  raw: jsonb('raw').notNull().$type<Record<string, unknown>>(),
  errorCode: text('error_code').notNull(),
  message: text('message'),
}, (t) => [primaryKey({ columns: [t.importJobId, t.rowNumber] })]);

export const exports = pgTable('exports', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  status: jobStatus('status').notNull().default('queued'),
  jobId: uuid('job_id'),
  filePath: text('file_path'),
  rowCount: integer('row_count'),
  params: jsonb('params').$type<Record<string, unknown> | null>(),
  error: text('error'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  expiresAt: ts('expires_at'),
}, (t) => [index('exports_created_ix').on(sql`${t.createdAt} desc`, sql`${t.id} desc`)]);

export const integrationSettings = pgTable('integration_settings', {
  key: text('key').primaryKey(),               // 'google_sheets'
  config: jsonb('config').notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  secretEnc: bytea('secret_enc'),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const migrationQuarantine = pgTable('migration_quarantine', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  legacyCollection: text('legacy_collection').notNull(),
  legacyId: char('legacy_id', { length: 24 }).notNull(),
  reason: text('reason').notNull(),
  raw: jsonb('raw').notNull().$type<Record<string, unknown>>(),
  resolvedAt: ts('resolved_at'),
  resolution: text('resolution'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('mq_uq').on(t.legacyCollection, t.legacyId, t.reason)]);

export const migrationState = pgTable('migration_state', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull().$type<Record<string, unknown>>(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const contactCounts = pgTable('contact_counts', {
  lifecycle: text('lifecycle').primaryKey(),
  count: bigint('count', { mode: 'number' }).notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});
