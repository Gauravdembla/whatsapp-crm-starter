import { pgTable, uuid, text, integer, jsonb, index, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';
import { ts, createdAt } from './_common.js';
import { batchRunStatus, batchStatus } from './enums.js';
import { users } from './users.js';
import { contacts } from './contacts.js';
import { whatsappConnections, campaigns } from './messaging.js';

export const batchRuns = pgTable('batch_runs', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull().default('fresh'),
  requestedCount: integer('requested_count'),
  batchSize: integer('batch_size').notNull(),
  labelPrefix: text('label_prefix'),
  labelSuffix: text('label_suffix'),
  runLabel: text('run_label'),
  status: batchRunStatus('status').notNull().default('reserving'),
  exportTarget: text('export_target').notNull().default('none'),
  /** The audience definition this run reserves from; null for legacy `{count, batchSize}` runs. */
  audience: jsonb('audience').$type<Record<string, unknown> | null>(),
  sheetSpreadsheetId: text('sheet_spreadsheet_id'),
  sheetTab: text('sheet_tab'),
  exportId: uuid('export_id'),
  reservedCount: integer('reserved_count').notNull().default(0),
  jobId: text('job_id'),
  error: text('error'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  completedAt: ts('completed_at'),
});

export const batches = pgTable('batches', {
  id: uuid('id').primaryKey(),
  runId: uuid('run_id').notNull().references(() => batchRuns.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  label: text('label').notNull().unique(),
  memberCount: integer('member_count').notNull().default(0),
  connectionId: uuid('connection_id').references(() => whatsappConnections.id),
  campaignId: uuid('campaign_id').references(() => campaigns.id),
  status: batchStatus('status').notNull().default('ready'),
  /** What tmc campaign_data accepted of this batch (14 Oct 2026); null until an upload ran. */
  tmcUploadedAt: ts('tmc_uploaded_at'),
  tmcRows: integer('tmc_rows'),
  tmcSkipped: integer('tmc_skipped'),
  tmcError: text('tmc_error'),
  /** Rows tmc deleted for this batch (replaced on re-upload, or cleared when old) and when it was cleared. */
  tmcDeleted: integer('tmc_deleted'),
  tmcClearedAt: ts('tmc_cleared_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('batches_run_seq_uq').on(t.runId, t.seq), index('batches_status_ix').on(t.status)]);

export const batchMembers = pgTable('batch_members', {
  batchId: uuid('batch_id').notNull().references(() => batches.id, { onDelete: 'cascade' }),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  phoneE164: text('phone_e164').notNull(),
  name: text('name'),
  email: text('email'),
  /** Set when the person was never sent (e.g. the number ran out of balance) and their reservation was released. */
  releasedAt: ts('released_at'),
}, (t) => [primaryKey({ columns: [t.batchId, t.phoneE164] }), index('batch_members_contact_ix').on(t.contactId)]);
