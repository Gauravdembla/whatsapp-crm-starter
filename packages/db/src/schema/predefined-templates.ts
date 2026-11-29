import { pgTable, uuid, text, char, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, updatedAt } from './_common.js';
import { users } from './users.js';

/** A named set of values that fills a WhatsApp template's {{1}}..{{n}} placeholders in one click. */
export const predefinedTemplates = pgTable('predefined_templates', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  name: text('name').notNull(),
  description: text('description'),
  values: text('values').array().notNull().default(sql`'{}'`),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('predefined_templates_name_uq').on(sql`lower(btrim(${t.name}))`)]);
