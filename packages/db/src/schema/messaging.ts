import { pgTable, uuid, text, char, integer, smallint, jsonb, boolean, bigint, date, index, uniqueIndex, primaryKey } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, ts, createdAt, updatedAt } from './_common.js';
import { provider, connectionStatus, campaignStatus, campaignAudienceType, recipientStatus } from './enums.js';
import { users, apiKeys } from './users.js';
import { contacts } from './contacts.js';

export const metaApps = pgTable('meta_apps', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  appId: text('app_id'),
  appSecretEnc: bytea('app_secret_enc'),
  verifyToken: text('verify_token').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const whatsappConnections = pgTable('whatsapp_connections', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  provider: provider('provider').notNull().default('meta_cloud'),
  metaAppId: uuid('meta_app_id').references(() => metaApps.id),
  name: text('name').notNull().unique(),
  phoneNumberId: text('phone_number_id').notNull(),
  wabaId: text('waba_id'),
  displayPhone: text('display_phone'),
  businessManagerId: text('business_manager_id'),
  graphVersion: text('graph_version').notNull().default('v21.0'),
  apiBaseUrl: text('api_base_url'),           // wa.team proxy base, null = graph.facebook.com
  accessTokenEnc: bytea('access_token_enc').notNull(),
  crmApiKeyEnc: bytea('crm_api_key_enc'),      // wa.team
  ratePerSec: integer('rate_per_sec').notNull().default(9),
  sendConcurrency: integer('send_concurrency').notNull().default(6),
  dailyLimit: integer('daily_limit'),
  messagingTier: text('messaging_tier'),
  qualityRating: text('quality_rating'),
  nameStatus: text('name_status'),
  status: connectionStatus('status').notNull().default('active'),
  pausedUntil: ts('paused_until'),
  lastError: text('last_error'),
  lastHealthAt: ts('last_health_at'),
  templatesSyncedAt: ts('templates_synced_at'),
  /** Why the last template sync could not read the WABA (401/403); the 6-hourly sync skips it for a week. */
  templatesSyncError: text('templates_sync_error'),
  templatesSyncFailedAt: ts('templates_sync_failed_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts('deleted_at'),
}, (t) => [
  // A phone_number_id is only meaningful inside its provider's namespace: wa.team issues its own ids,
  // and the same number may legitimately be configured under both providers during a provider switch.
  uniqueIndex('wa_conn_phone_uq').on(t.phoneNumberId, t.provider).where(sql`${t.deletedAt} is null`),
  index('wa_conn_status_ix').on(t.status),
]);

export const messageTemplates = pgTable('message_templates', {
  id: uuid('id').primaryKey(),
  connectionId: uuid('connection_id').notNull().references(() => whatsappConnections.id, { onDelete: 'cascade' }),
  metaTemplateId: text('meta_template_id').notNull(),
  name: text('name').notNull(),
  language: text('language').notNull(),
  category: text('category'),
  status: text('status').notNull(),
  components: jsonb('components').notNull().$type<unknown[]>(),
  headerFormat: text('header_format').notNull().default('NONE'),
  headerText: text('header_text'),
  bodyText: text('body_text'),
  footerText: text('footer_text'),
  bodyParamCount: integer('body_param_count').notNull().default(0),
  headerParamCount: integer('header_param_count').notNull().default(0),
  paramStyle: text('param_style').notNull().default('positional'),
  buttons: jsonb('buttons').notNull().default(sql`'[]'::jsonb`).$type<unknown[]>(),
  syncedAt: ts('synced_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
}, (t) => [
  uniqueIndex('msg_tpl_uq').on(t.connectionId, t.metaTemplateId),
  index('msg_tpl_conn_ix').on(t.connectionId, t.status, t.name),
]);

export const mediaAssets = pgTable('media_assets', {
  id: uuid('id').primaryKey(),
  connectionId: uuid('connection_id').notNull().references(() => whatsappConnections.id, { onDelete: 'cascade' }),
  sourceUrl: text('source_url').notNull(),
  sha256: text('sha256').notNull(),
  mime: text('mime'),
  metaMediaId: text('meta_media_id'),
  uploadedAt: ts('uploaded_at'),
  expiresAt: ts('expires_at'),
}, (t) => [uniqueIndex('media_assets_uq').on(t.connectionId, t.sha256)]);

export const campaigns = pgTable('campaigns', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
  connectionId: uuid('connection_id').notNull().references(() => whatsappConnections.id),
  templateId: uuid('template_id').references(() => messageTemplates.id),
  templateSnapshot: jsonb('template_snapshot').$type<Record<string, unknown> | null>(),
  bodyParams: jsonb('body_params').notNull().default(sql`'[]'::jsonb`).$type<unknown>(),
  headerParam: jsonb('header_param').$type<Record<string, unknown> | null>(),
  buttonParams: jsonb('button_params').notNull().default(sql`'[]'::jsonb`).$type<unknown[]>(),
  audienceType: campaignAudienceType('audience_type').notNull(),
  audienceRef: jsonb('audience_ref').notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  scheduleType: text('schedule_type').notNull().default('immediate'),
  scheduledAt: ts('scheduled_at'),
  status: campaignStatus('status').notNull().default('draft'),
  pauseReason: text('pause_reason'),
  parentCampaignId: uuid('parent_campaign_id'),
  batchId: uuid('batch_id'),
  source: text('source').notNull().default('ui'),
  apiKeyId: uuid('api_key_id').references(() => apiKeys.id),
  idempotencyKey: text('idempotency_key'),
  scheduleJobId: text('schedule_job_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  startedAt: ts('started_at'),
  completedAt: ts('completed_at'),
  cancelledAt: ts('cancelled_at'),
}, (t) => [
  index('campaigns_status_ix').on(t.status, t.scheduledAt),
  index('campaigns_created_ix').on(sql`${t.createdAt} desc`),
  index('campaigns_conn_ix').on(t.connectionId, t.status),
  // Serves the per-connection "last campaign that ran" lookup behind the sender-usage report.
  index('campaigns_conn_started_ix').on(t.connectionId, sql`${t.startedAt} desc`).where(sql`${t.startedAt} is not null`),
  uniqueIndex('campaigns_idem_uq').on(t.apiKeyId, t.idempotencyKey).where(sql`${t.idempotencyKey} is not null`),
]);

export const campaignStats = pgTable('campaign_stats', {
  campaignId: uuid('campaign_id').primaryKey().references(() => campaigns.id, { onDelete: 'cascade' }),
  total: integer('total').notNull().default(0),
  queued: integer('queued').notNull().default(0),
  sending: integer('sending').notNull().default(0),
  sent: integer('sent').notNull().default(0),
  delivered: integer('delivered').notNull().default(0),
  read: integer('read').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  cancelled: integer('cancelled').notNull().default(0),
  firstSentAt: ts('first_sent_at'),
  lastEventAt: ts('last_event_at'),
  updatedAt: updatedAt(),
});

export const campaignRecipients = pgTable('campaign_recipients', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  campaignId: uuid('campaign_id').notNull().references(() => campaigns.id, { onDelete: 'cascade' }),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  phoneE164: text('phone_e164').notNull(),
  name: text('name'),
  email: text('email'),
  mergeContext: jsonb('merge_context').$type<Record<string, unknown> | null>(),
  status: recipientStatus('status').notNull().default('queued'),
  attempts: smallint('attempts').notNull().default(0),
  wamid: text('wamid'),
  /** The provider's own send reference. wa.team calls it queue_id; Meta Cloud issues none. */
  providerRef: text('provider_ref'),
  errorCode: integer('error_code'),
  errorTitle: text('error_title'),
  errorDetail: text('error_detail'),
  claimedAt: ts('claimed_at'),
  sentAt: ts('sent_at'),
  deliveredAt: ts('delivered_at'),
  readAt: ts('read_at'),
  failedAt: ts('failed_at'),
  lastEventAt: ts('last_event_at'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('cr_campaign_phone_uq').on(t.campaignId, t.phoneE164),
  uniqueIndex('cr_wamid_uq').on(t.wamid).where(sql`${t.wamid} is not null`),
  index('cr_claim_ix').on(t.campaignId, t.status, t.id),
  index('cr_error_ix').on(t.campaignId, t.errorCode).where(sql`${t.status} = 'failed'`),
  index('cr_contact_ix').on(t.contactId, sql`${t.id} desc`).where(sql`${t.contactId} is not null`),
  index('cr_campaign_contact_ix').on(t.campaignId, t.contactId).where(sql`${t.contactId} is not null`),
  index('cr_sending_ix').on(t.claimedAt).where(sql`${t.status} = 'sending'`),
]);

export const messageEvents = pgTable('message_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  recipientId: bigint('recipient_id', { mode: 'number' }).references(() => campaignRecipients.id, { onDelete: 'set null' }),
  wamid: text('wamid').notNull(),
  status: text('status').notNull(),
  occurredAt: ts('occurred_at').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  errorCode: integer('error_code'),
  errorTitle: text('error_title'),
  errorMessage: text('error_message'),
  errorDetails: text('error_details'),
  conversationId: text('conversation_id'),
  conversationOrigin: text('conversation_origin'),
  pricingCategory: text('pricing_category'),
  billable: boolean('billable'),
  raw: jsonb('raw').$type<Record<string, unknown> | null>(),
}, (t) => [
  uniqueIndex('msg_events_uq').on(t.wamid, t.status),
  index('msg_events_recipient_ix').on(t.recipientId, t.occurredAt),
]);

export const webhookInbox = pgTable('webhook_inbox', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  appSlug: text('app_slug'),
  wabaId: text('waba_id'),
  phoneNumberId: text('phone_number_id'),
  signatureValid: boolean('signature_valid').notNull().default(false),
  payload: jsonb('payload').notNull().$type<Record<string, unknown>>(),
  processedAt: ts('processed_at'),
  error: text('error'),
  attempts: smallint('attempts').notNull().default(0),
}, (t) => [index('webhook_inbox_pending_ix').on(t.id).where(sql`${t.processedAt} is null`)]);

/** A message this CRM did not send, learned from a status callback whose wamid matches no recipient. */
export const externalMessages = pgTable('external_messages', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  wamid: text('wamid').notNull().unique(),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  phoneE164: text('phone_e164').notNull(),
  connectionId: uuid('connection_id').references(() => whatsappConnections.id, { onDelete: 'set null' }),
  phoneNumberId: text('phone_number_id'),
  wabaId: text('waba_id'),
  templateName: text('template_name'),
  campaignLabel: text('campaign_label'),
  /** wa.team's queue_id from the send acknowledgement, when that reached us before the statuses. */
  providerRef: text('provider_ref'),
  status: recipientStatus('status').notNull(),
  sentAt: ts('sent_at'),
  deliveredAt: ts('delivered_at'),
  readAt: ts('read_at'),
  failedAt: ts('failed_at'),
  errorCode: integer('error_code'),
  errorTitle: text('error_title'),
  errorDetail: text('error_detail'),
  lastEventAt: ts('last_event_at').notNull(),
  createdAt: createdAt(),
}, (t) => [
  index('external_messages_contact_ix').on(t.contactId, sql`${t.lastEventAt} desc`),
  index('external_messages_phone_ix').on(t.phoneE164, sql`${t.lastEventAt} desc`),
  index('external_messages_connection_sent_ix').on(t.connectionId, t.sentAt).where(sql`${t.connectionId} is not null`),
]);

/** Patterns that mark a reply as noise for reporting. Never affects opt-out handling. */
export const replyIgnoreRules = pgTable('reply_ignore_rules', {
  id: uuid('id').primaryKey(),
  pattern: text('pattern'),
  match: text('match').notNull().default('exact'),
  type: text('type'),
  note: text('note'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const inboundMessages = pgTable('inbound_messages', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  connectionId: uuid('connection_id').references(() => whatsappConnections.id, { onDelete: 'set null' }),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  wamid: text('wamid').notNull().unique(),
  fromPhone: text('from_phone').notNull(),
  type: text('type').notNull(),
  textBody: text('text_body'),
  payload: jsonb('payload').$type<Record<string, unknown> | null>(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  isOptOut: boolean('is_opt_out').notNull().default(false),
  isIgnored: boolean('is_ignored').notNull().default(false),
  ignoredRuleId: uuid('ignored_rule_id').references(() => replyIgnoreRules.id, { onDelete: 'set null' }),
  handledAt: ts('handled_at'),
  /** AI verdict on a typed reply: pending | unsubscribe | keep | unsure. */
  optOutCheck: text('opt_out_check'),
  optOutReason: text('opt_out_reason'),
  /** What the reply says about interest: interested | not_interested | question | other (null: not judged). */
  interest: text('interest'),
  interestReason: text('interest_reason'),
}, (t) => [
  index('inbound_contact_ix').on(t.contactId, sql`${t.receivedAt} desc`),
  index('inbound_text_ix').on(sql`lower(${t.textBody})`, t.contactId).where(sql`${t.textBody} is not null and ${t.contactId} is not null`),
  index('inbound_conn_ix').on(t.connectionId, sql`${t.receivedAt} desc`),
  index('inbound_optout_review_ix').on(sql`${t.receivedAt} desc`).where(sql`${t.optOutCheck} in ('unsure', 'pending')`),
  index('inbound_interested_ix').on(t.contactId, sql`${t.receivedAt} desc`).where(sql`${t.interest} = 'interested' and ${t.contactId} is not null`),
]);

export const connectionDailyCounts = pgTable('connection_daily_counts', {
  connectionId: uuid('connection_id').notNull().references(() => whatsappConnections.id, { onDelete: 'cascade' }),
  day: date('day', { mode: 'string' }).notNull(),
  sent: integer('sent').notNull().default(0),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.connectionId, t.day] })]);
