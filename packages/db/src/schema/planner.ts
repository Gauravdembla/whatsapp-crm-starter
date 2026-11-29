import { pgTable, uuid, text, integer, jsonb, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, updatedAt, ts } from './_common.js';
import { users } from './users.js';
import { batchRuns } from './batches.js';

/**
 * A suggested run for one webinar: which data sets and how many from each, and which WABA numbers send
 * how many batches. Rows carry the suggestion and the owner's decision. status: building | ready | failed | used | discarded.
 */
export const plannerPlans = pgTable('planner_plans', {
  id: uuid('id').primaryKey(),
  targetDate: date('target_date', { mode: 'string' }).notNull(),
  sheetTab: text('sheet_tab').notNull(),
  status: text('status').notNull().default('building'),
  settings: jsonb('settings').notNull().$type<Record<string, unknown>>(),
  dataRows: jsonb('data_rows').notNull().default(sql`'[]'::jsonb`).$type<unknown[]>(),
  wabaRows: jsonb('waba_rows').notNull().default(sql`'[]'::jsonb`).$type<unknown[]>(),
  facts: jsonb('facts').notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  error: text('error'),
  jobId: uuid('job_id'),
  runId: uuid('run_id').references(() => batchRuns.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  usedAt: ts('used_at'),
  /** Deleted from Plan a run; the row stays so the run it made keeps its history. */
  deletedAt: ts('deleted_at'),
}, (t) => [index('planner_plans_created_ix').on(sql`${t.createdAt} desc`)]);

/**
 * Standing feedback the planner follows. kind: data | waba. action: never | always | max (data) | batches (waba).
 * target: a data-set value (or group token) or a WABA number in +E.164.
 */
export const plannerRules = pgTable('planner_rules', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  target: text('target').notNull(),
  action: text('action').notNull(),
  value: integer('value'),
  note: text('note'),
  /** Applies to webinars before this date only (a spam-struck number rests 3 months, the owner 7 Oct 2026). */
  until: date('until', { mode: 'string' }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('planner_rules_uq').on(t.kind, t.target, t.action)]);
