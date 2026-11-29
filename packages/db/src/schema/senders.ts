import { pgTable, uuid, text, integer, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ts } from './_common.js';
import { whatsappConnections } from './messaging.js';

/**
 * Which WABA number sent which batch, and its quality rating when the batch went out (from the
 * "Setup WA.Team Campaigns" and "WABA Using" tabs). The first rating captured is kept: ratings change.
 */
export const campaignSenderLog = pgTable('campaign_sender_log', {
  id: uuid('id').primaryKey(),
  sourceId: text('source_id').notNull(),
  /** wa.team's campaign id when the sheet has one, else batch id + time: what makes a row the same row next sync. */
  campaignKey: text('campaign_key').notNull(),
  batchId: text('batch_id').notNull(),
  campaignName: text('campaign_name'),
  campaignAt: ts('campaign_at'),
  campaignDate: date('campaign_date', { mode: 'string' }).notNull(),
  wabaNumber: text('waba_number').notNull(),
  connectionId: uuid('connection_id').references(() => whatsappConnections.id, { onDelete: 'set null' }),
  templateName: text('template_name'),
  externalCampaignId: text('external_campaign_id'),
  campaignStatus: text('campaign_status'),
  /** "WABA Status" from the WABA Using tab, as it read at the first sync after the send. */
  qualityRating: text('quality_rating'),
  /** "Limit" from the WABA Using tab (the number's messaging tier), captured with the rating. */
  messagingLimit: text('messaging_limit'),
  /** The CRM's own rating for the matched sender at the same moment. */
  crmQualityRating: text('crm_quality_rating'),
  qualityCapturedAt: ts('quality_captured_at'),
  sheetRow: integer('sheet_row'),
  firstSyncedAt: ts('first_synced_at').notNull().defaultNow(),
  lastSyncedAt: ts('last_synced_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('csl_campaign_key_uq').on(t.campaignKey),
  index('csl_batch_ix').on(t.batchId),
  index('csl_date_ix').on(sql`${t.campaignDate} desc`, t.campaignAt),
  index('csl_connection_ix').on(t.connectionId, sql`${t.campaignAt} desc`).where(sql`${t.connectionId} is not null`),
]);
