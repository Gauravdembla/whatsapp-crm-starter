import { pgTable, uuid, text, char, integer, jsonb, smallint, boolean, bigint, index, uniqueIndex, primaryKey, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, updatedAt, ts } from './_common.js';
import { contactLifecycle, actorType, campaignUsageKind, activityType } from './enums.js';
import { users } from './users.js';
import { tags, courses } from './catalog.js';

export const contacts = pgTable('contacts', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  lifecycle: contactLifecycle('lifecycle').notNull().default('lead'),
  name: text('name'),
  email: text('email'),
  emailRaw: text('email_raw'),
  phoneE164: text('phone_e164'),
  phoneNational: text('phone_national'),
  phoneCountry: char('phone_country', { length: 2 }),
  phoneIsMobile: boolean('phone_is_mobile'),
  phoneRaw: text('phone_raw'),
  whatsappE164: text('whatsapp_e164'),
  whatsappRaw: text('whatsapp_raw'),
  personalisedAttachment: text('personalised_attachment'),
  // promoted attribution fields
  leadSource: text('lead_source'),
  primaryLeadSource: text('primary_lead_source'),
  utmSource: text('utm_source'),
  utmMedium: text('utm_medium'),
  utmCampaign: text('utm_campaign'),
  utmContent: text('utm_content'),
  utmTerm: text('utm_term'),
  clidType: text('clid_type'),
  clidValue: text('clid_value'),
  agency: text('agency'),
  city: text('city'),
  attributes: jsonb('attributes').notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  // campaign usage denormalisation
  waExportCount: integer('wa_export_count').notNull().default(0),
  lastWaExportAt: ts('last_wa_export_at'),
  waBatchLabel: text('wa_batch_label'),
  suppressedAt: ts('suppressed_at'),
  ownerId: uuid('owner_id').references(() => users.id),
  searchText: text('search_text').generatedAlwaysAs(sql`coalesce(name,'') || ' ' || coalesce(email,'') || ' ' || coalesce(phone_national,'')`),
  createdByActor: actorType('created_by_actor'),
  createdById: uuid('created_by_id'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts('deleted_at'),
}, (t) => [
  uniqueIndex('contacts_email_uq').on(t.email).where(sql`${t.email} is not null and ${t.deletedAt} is null`),
  uniqueIndex('contacts_phone_uq').on(t.phoneE164).where(sql`${t.phoneE164} is not null and ${t.deletedAt} is null`),
  index('contacts_whatsapp_ix').on(t.whatsappE164).where(sql`${t.whatsappE164} is not null`),
  index('contacts_phone_nat_ix').on(sql`${t.phoneNational} text_pattern_ops`),
  /** GPay screenshots show only the payer's last four digits (25 Oct 2026). */
  index('contacts_phone_last4_ix').on(sql`right(${t.phoneE164}, 4)`).where(sql`${t.phoneE164} is not null and ${t.deletedAt} is null`),
  index('contacts_list_ix').on(t.lifecycle, sql`${t.createdAt} desc`, sql`${t.id} desc`).where(sql`${t.deletedAt} is null`),
  index('contacts_fresh_ix').on(t.createdAt, t.id).where(sql`${t.lifecycle} = 'lead' and ${t.deletedAt} is null and ${t.suppressedAt} is null and ${t.lastWaExportAt} is null and ${t.phoneE164} is not null`),
  index('contacts_wa_batch_ix').on(t.waBatchLabel).where(sql`${t.waBatchLabel} is not null`),
  index('contacts_search_trgm').using('gin', sql`${t.searchText} gin_trgm_ops`),
  index('contacts_email_pattern_ix').on(sql`${t.email} text_pattern_ops`),
  index('contacts_name_pattern_ix').on(sql`lower(${t.name}) text_pattern_ops`),
  index('contacts_lead_source_ix').on(t.leadSource).where(sql`${t.leadSource} is not null`),
  index('contacts_primary_lead_source_ix').on(t.primaryLeadSource).where(sql`${t.primaryLeadSource} is not null`),
  index('contacts_no_lead_source_ix').on(t.createdAt, t.id).where(sql`${t.leadSource} is null and ${t.primaryLeadSource} is null and ${t.deletedAt} is null`),
  index('contacts_whatsapp_enquiry_ix').on(t.createdAt, t.id).where(sql`(${t.leadSource} like 'WABA-%' or ${t.primaryLeadSource} like 'WABA-%') and ${t.deletedAt} is null`),
  index('contacts_last_export_ix').on(t.lastWaExportAt).where(sql`${t.lastWaExportAt} is not null and ${t.deletedAt} is null`),
  index('contacts_suppressed_ix').on(t.suppressedAt).where(sql`${t.suppressedAt} is not null and ${t.deletedAt} is null`),
  index('contacts_no_mobile_ix').on(t.id).where(sql`${t.phoneE164} is null and ${t.deletedAt} is null`),
  index('contacts_deleted_ix').on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
  index('contacts_webinar_tag_ix').on(sql`(${t.attributes} ->> 'webinar_tag')`).where(sql`${t.attributes} ? 'webinar_tag'`),
  index('contacts_utm_campaign_ix').on(t.utmCampaign).where(sql`${t.utmCampaign} is not null`),
  index('contacts_agency_ix').on(t.agency).where(sql`${t.agency} is not null`),
  index('contacts_city_ix').on(t.city).where(sql`${t.city} is not null`),
  index('contacts_attributes_gin').using('gin', t.attributes),
  index('contacts_owner_ix').on(t.ownerId).where(sql`${t.ownerId} is not null`),
]);

export const contactTags = pgTable('contact_tags', {
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  tagId: uuid('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  appliedAt: ts('applied_at').notNull().defaultNow(),
  appliedByActor: actorType('applied_by_actor'),
  appliedById: uuid('applied_by_id'),
}, (t) => [primaryKey({ columns: [t.contactId, t.tagId] }), index('contact_tags_tag_ix').on(t.tagId, t.contactId)]);

export const suppressions = pgTable('suppressions', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  phoneE164: text('phone_e164'),
  phoneNational: text('phone_national'),
  email: text('email'),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  reason: text('reason'),
  source: text('source').notNull().default('manual'),
  snapshot: jsonb('snapshot').$type<Record<string, unknown> | null>(),
  createdByActor: actorType('created_by_actor'),
  createdById: uuid('created_by_id'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('suppressions_phone_uq').on(t.phoneE164).where(sql`${t.phoneE164} is not null`),
  uniqueIndex('suppressions_email_uq').on(t.email).where(sql`${t.email} is not null`),
  index('suppressions_phone_nat_ix').on(t.phoneNational),
  check('suppressions_key_chk', sql`${t.phoneE164} is not null or ${t.email} is not null`),
]);

export const exportBatches = pgTable('export_batches', {
  id: uuid('id').primaryKey(),
  labelPrefix: text('label_prefix'),
  labelSuffix: text('label_suffix'),
  requestedCount: integer('requested_count'),
  batchSize: integer('batch_size'),
  totalExported: integer('total_exported'),
  destination: text('destination').notNull(),
  sheetId: text('sheet_id'),
  sheetTab: text('sheet_tab'),
  jobId: uuid('job_id'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const contactCampaignUsage = pgTable('contact_campaign_usage', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  kind: campaignUsageKind('kind').notNull(),
  batchLabel: text('batch_label'),
  exportBatchId: uuid('export_batch_id').references(() => exportBatches.id),
  campaignId: uuid('campaign_id'),
  usedAt: ts('used_at').notNull().defaultNow(),
}, (t) => [
  index('ccu_contact_ix').on(t.contactId, sql`${t.usedAt} desc`),
  index('ccu_batch_ix').on(t.batchLabel).where(sql`${t.batchLabel} is not null`),
  index('ccu_campaign_ix').on(t.campaignId, t.contactId).where(sql`${t.campaignId} is not null`),
  uniqueIndex('ccu_dedupe_uq').on(t.contactId, t.kind, sql`coalesce(${t.batchLabel}, '')`, t.usedAt),
]);

export const notes = pgTable('notes', {
  id: uuid('id').primaryKey(),
  legacyId: char('legacy_id', { length: 24 }).unique(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  pinned: boolean('pinned').notNull().default(false),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('notes_contact_ix').on(t.contactId, sql`${t.createdAt} desc`)]);

export const activities = pgTable('activities', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  type: activityType('type').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  data: jsonb('data').$type<Record<string, unknown> | null>(),
  actorType: actorType('actor_type').notNull(),
  actorId: uuid('actor_id'),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
}, (t) => [index('activities_contact_ix').on(t.contactId, sql`${t.occurredAt} desc`)]);

export const enrolments = pgTable('enrolments', {
  id: uuid('id').primaryKey(),
  contactId: uuid('contact_id').notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  courseId: uuid('course_id').notNull().references(() => courses.id),
  status: text('status').notNull().default('enrolled'),
  enrolledAt: ts('enrolled_at').notNull().defaultNow(),
  completedAt: ts('completed_at'),
  source: text('source'),
  externalRef: text('external_ref'),
}, (t) => [uniqueIndex('enrolments_uq').on(t.contactId, t.courseId), index('enrolments_course_ix').on(t.courseId)]);

export const personalInformation = pgTable('personal_information', {
  contactId: uuid('contact_id').primaryKey().references(() => contacts.id, { onDelete: 'cascade' }),
  onWhatsapp: boolean('on_whatsapp'),
  hubLoggedIn: boolean('hub_logged_in'),
  inTelegramGroup: boolean('in_telegram_group'),
  health: smallint('health'),
  money: smallint('money'),
  career: smallint('career'),
  relationship: smallint('relationship'),
  emotion: smallint('emotion'),
  spirituality: smallint('spirituality'),
  remark: text('remark'),
  updatedBy: uuid('updated_by'),
  updatedAt: updatedAt(),
}, (t) => [check('pi_scores_chk', sql`coalesce(${t.health},0) between 0 and 10 and coalesce(${t.money},0) between 0 and 10 and coalesce(${t.career},0) between 0 and 10 and coalesce(${t.relationship},0) between 0 and 10 and coalesce(${t.emotion},0) between 0 and 10 and coalesce(${t.spirituality},0) between 0 and 10`)]);

export const contactMessageStats = pgTable('contact_message_stats', {
  contactId: uuid('contact_id').primaryKey().references(() => contacts.id, { onDelete: 'cascade' }),
  sent: integer('sent').notNull().default(0),
  delivered: integer('delivered').notNull().default(0),
  read: integer('read').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  lastSentAt: ts('last_sent_at'),
  lastDeliveredAt: ts('last_delivered_at'),
  lastReadAt: ts('last_read_at'),
  lastFailedAt: ts('last_failed_at'),
  lastInboundAt: ts('last_inbound_at'),
  lastCampaignId: uuid('last_campaign_id'),
});
