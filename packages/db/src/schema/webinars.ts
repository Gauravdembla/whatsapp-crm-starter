import { pgTable, uuid, text, jsonb, boolean, index, uniqueIndex, bigint } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ts, createdAt, updatedAt } from './_common.js';
import { webinarRole } from './enums.js';
import { users } from './users.js';

export const webinarTagRules = pgTable('webinar_tag_rules', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  prefixFormat: text('prefix_format').notNull().default(''),
  content: text('content').notNull().default(''),
  suffix: text('suffix').notNull().default(''),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const webinars = pgTable('webinars', {
  id: uuid('id').primaryKey(),
  legacyId: text('legacy_id').unique(),
  programCode: text('program_code').notNull(),
  role: webinarRole('role').notNull().default('future'),
  webinarId: text('webinar_id'),
  programName: text('program_name'),
  eventType: text('event_type'),
  duration: text('duration'),
  template: text('template'),
  waGroupLink: text('wa_group_link'),
  waGroupName: text('wa_group_name'),
  registrationLink: text('registration_link'),
  joiningLink: text('joining_link'),
  startsAt: ts('starts_at'),
  tz: text('tz').notNull().default('Asia/Kolkata'),
  dayLabel: text('day_label'),
  dateLabel: text('date_label'),
  timeLabel: text('time_label'),
  tag: text('tag'),
  tagLocked: boolean('tag_locked').notNull().default(false),
  tagRuleId: uuid('tag_rule_id').references(() => webinarTagRules.id),
  transitionAt: ts('transition_at'),
  successorId: uuid('successor_id'),
  custom: jsonb('custom').notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  transitionJobId: text('transition_job_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('webinars_current_uq').on(t.programCode).where(sql`${t.role} = 'current'`),
  uniqueIndex('webinars_webinar_id_uq').on(t.webinarId).where(sql`${t.webinarId} is not null`),
  index('webinars_role_ix').on(t.role, t.transitionAt),
]);

export const webinarHistory = pgTable('webinar_history', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  webinarId: uuid('webinar_id').notNull().references(() => webinars.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  snapshot: jsonb('snapshot').$type<Record<string, unknown> | null>(),
  actorId: uuid('actor_id'),
  at: ts('at').notNull().defaultNow(),
}, (t) => [index('webinar_history_ix').on(t.webinarId, sql`${t.at} desc`)]);
