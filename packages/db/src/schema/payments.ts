import { pgTable, uuid, text, char, numeric, jsonb, bigint, integer, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, updatedAt, ts } from './_common.js';
import { actorType, webhookEvent } from './enums.js';
import { contacts } from './contacts.js';

/** One row per payment taken in an external system (Razorpay, TagMango, the website). Append-only trail. */
export const payments = pgTable('payments', {
  id: uuid('id').primaryKey(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  externalId: text('external_id'),
  provider: text('provider').notNull().default('other'),
  amount: numeric('amount', { precision: 14, scale: 2, mode: 'string' }).notNull(),
  currency: char('currency', { length: 3 }).notNull().default('INR'),
  status: text('status').notNull(),
  description: text('description'),
  product: text('product'),
  paidAt: ts('paid_at').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
  raw: jsonb('raw').$type<Record<string, unknown> | null>(),
  createdByActor: actorType('created_by_actor'),
  createdById: uuid('created_by_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  // A provider replaying its webhook must update the same row, never append a second one.
  uniqueIndex('payments_provider_external_uq').on(t.provider, t.externalId).where(sql`${t.externalId} is not null`),
  index('payments_contact_ix').on(t.contactId, sql`${t.paidAt} desc`),
  index('payments_paid_at_ix').on(sql`${t.paidAt} desc`, sql`${t.id} desc`),
  index('payments_provider_ix').on(t.provider, sql`${t.paidAt} desc`),
  index('payments_status_ix').on(t.status, sql`${t.paidAt} desc`),
]);

/**
 * Spool for per-message webhook events. A 50k-recipient campaign produces up to 200k of these,
 * so they are appended here and drained by `message_events.flush`, which enriches them in bulk
 * and writes ONE `webhook_deliveries` row per (subscription, event type, batch of N).
 * Rows are deleted as they are flushed — `message_events` keeps the permanent record.
 */
export const messageEventOutbox = pgTable('message_event_outbox', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  type: webhookEvent('type').notNull(),
  recipientId: bigint('recipient_id', { mode: 'number' }),
  inboundId: bigint('inbound_id', { mode: 'number' }),
  wamid: text('wamid').notNull(),
  status: text('status').notNull(),
  occurredAt: ts('occurred_at').notNull(),
  errorCode: integer('error_code'),
  errorTitle: text('error_title'),
  errorDetail: text('error_detail'),
  createdAt: createdAt(),
}, (t) => [index('meo_drain_ix').on(t.type, t.id)]);
