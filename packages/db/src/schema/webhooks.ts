import { pgTable, uuid, text, jsonb, boolean, integer, smallint, bigint, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, ts, createdAt, updatedAt } from './_common.js';
import { webhookEvent, deliveryStatus, actorType } from './enums.js';
import { users } from './users.js';

export const webhookSubscriptions = pgTable('webhook_subscriptions', {
  id: uuid('id').primaryKey(),
  legacyId: text('legacy_id').unique(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  secretEnc: bytea('secret_enc').notNull(),
  events: webhookEvent('events').array().notNull(),
  isEnabled: boolean('is_enabled').notNull().default(true),
  headers: jsonb('headers').$type<Record<string, string> | null>(),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  lastSuccessAt: ts('last_success_at'),
  lastFailureAt: ts('last_failure_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const domainEvents = pgTable('domain_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  eventId: uuid('event_id').notNull().unique(),
  type: webhookEvent('type').notNull(),
  aggregateType: text('aggregate_type'),
  aggregateId: text('aggregate_id'),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  actorType: actorType('actor_type'),
  actorId: uuid('actor_id'),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
}, (t) => [index('domain_events_time_ix').on(t.occurredAt), index('domain_events_type_ix').on(t.type, sql`${t.occurredAt} desc`)]);

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey(),
  subscriptionId: uuid('subscription_id').notNull().references(() => webhookSubscriptions.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').notNull(),
  eventType: webhookEvent('event_type').notNull(),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  status: deliveryStatus('status').notNull().default('pending'),
  attempts: smallint('attempts').notNull().default(0),
  nextAttemptAt: ts('next_attempt_at'),
  responseStatus: integer('response_status'),
  responseBody: text('response_body'),
  durationMs: integer('duration_ms'),
  lastError: text('last_error'),
  createdAt: createdAt(),
  deliveredAt: ts('delivered_at'),
}, (t) => [
  index('wd_pending_ix').on(t.nextAttemptAt).where(sql`${t.status} in ('pending','failed')`),
  index('wd_sub_ix').on(t.subscriptionId, sql`${t.createdAt} desc`),
]);
