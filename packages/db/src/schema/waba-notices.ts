import { pgTable, uuid, text, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ts } from './_common.js';
import { users } from './users.js';

/**
 * Meta's "Your WhatsApp Business account is violating policy" notices (20 Oct 2026). The named number and every number
 * sharing its WABA go into the do-not-use zone: a planner "never" rule each, and the registry keeps the reason.
 * kind: spam | review_confirmed. source: paste | webhook | forward.
 */
export const wabaPolicyNotices = pgTable('waba_policy_notices', {
  id: uuid('id').primaryKey(),
  messageId: text('message_id'),
  receivedAt: ts('received_at').notNull(),
  source: text('source').notNull(),
  subject: text('subject'),
  kind: text('kind').notNull(),
  accountName: text('account_name').notNull(),
  number: text('number'),
  metaWabaId: text('meta_waba_id'),
  registryWabaId: text('registry_waba_id'),
  numbersMarked: text('numbers_marked').array().notNull().default(sql`'{}'::text[]`),
  excerpt: text('excerpt'),
  clearedAt: timestamp('cleared_at', { withTimezone: true }),
  clearedBy: uuid('cleared_by').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('waba_policy_notices_msg_uq').on(t.messageId, t.accountName, t.kind).where(sql`message_id is not null`),
  index('waba_policy_notices_active_ix').on(sql`${t.receivedAt} desc`).where(sql`cleared_at is null`),
]);
