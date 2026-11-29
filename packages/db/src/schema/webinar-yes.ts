import { pgTable, uuid, text, integer, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { ts } from './_common.js';
import { contacts } from './contacts.js';
import { whatsappConnections } from './messaging.js';

/** A "yes, I'll attend" press checked against the scheduler sheet under its webinar tag. status: in_sheet | missing | sent | failed. */
export const webinarYesChecks = pgTable('webinar_yes_checks', {
  id: uuid('id').primaryKey(),
  webinarTag: text('webinar_tag').notNull(),
  phoneE164: text('phone_e164').notNull(),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  /** The WABA number that received the press. */
  connectionId: uuid('connection_id').references(() => whatsappConnections.id, { onDelete: 'set null' }),
  button: text('button').notNull(),
  pressedAt: ts('pressed_at').notNull(),
  status: text('status').notNull(),
  firstMissingAt: ts('first_missing_at'),
  checkedAt: ts('checked_at').notNull().defaultNow(),
  sentAt: ts('sent_at'),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: ts('last_attempt_at'),
  lastError: text('last_error'),
  responseStatus: integer('response_status'),
}, (t) => [
  uniqueIndex('wyc_tag_phone_uq').on(t.webinarTag, t.phoneE164),
  index('wyc_status_ix').on(t.webinarTag, t.status),
]);
