import { pgTable, uuid, text, boolean, char, integer, jsonb, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, updatedAt, ts } from './_common.js';
import { customFieldType, customFieldStorage } from './enums.js';

export const tags = pgTable('tags', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  name: text('name').notNull(),
  nameNormalized: text('name_normalized').generatedAlwaysAs(sql`lower(btrim(name))`),
  color: text('color'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('tags_name_uq').on(t.nameNormalized)]);

export const customFieldDefinitions = pgTable('custom_field_definitions', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  key: text('key').notNull(),
  label: text('label').notNull(),
  description: text('description'),
  type: customFieldType('type').notNull().default('string'),
  storage: customFieldStorage('storage').notNull().default('jsonb'),
  columnName: text('column_name'),
  showInTable: boolean('show_in_table').notNull().default(false),
  isSystem: boolean('is_system').notNull().default(false),
  isSensitive: boolean('is_sensitive').notNull().default(false),
  options: jsonb('options').$type<string[] | null>(),
  position: integer('position').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: ts('archived_at'),
}, (t) => [
  uniqueIndex('cfd_key_uq').on(t.key),
  uniqueIndex('cfd_label_uq').on(sql`lower(${t.label})`).where(sql`${t.archivedAt} is null`),
  uniqueIndex('cfd_column_uq').on(t.columnName).where(sql`${t.columnName} is not null`),
]);

export const courses = pgTable('courses', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  name: text('name').notNull(),
  code: text('code'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('courses_name_uq').on(sql`lower(${t.name})`)]);
