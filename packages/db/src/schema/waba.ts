import { pgTable, text, index } from 'drizzle-orm/pg-core';
import { ts } from './_common.js';

/**
 * Every sending number from the WABA Details sheet ("Wa.Team ( V2 ) WABA" and "Wa.Cloud WABA") with its BM, and
 * its live state from Meta (`/{waba-id}/phone_numbers` with the BM's own token). excludedReason: why it is never
 * suggested (❌ in the channel name, PENDING, not connected).
 */
export const wabaNumbers = pgTable('waba_numbers', {
  number: text('number').primaryKey(),
  bm: text('bm'),
  channelName: text('channel_name'),
  platform: text('platform').notNull(),
  wabaId: text('waba_id'),
  phoneNumberId: text('phone_number_id'),
  sheetQuality: text('sheet_quality'),
  sheetLimit: text('sheet_limit'),
  sheetStatus: text('sheet_status'),
  liveQuality: text('live_quality'),
  liveStatus: text('live_status'),
  liveBmLimit: text('live_bm_limit'),
  nameStatus: text('name_status'),
  liveCheckedAt: ts('live_checked_at'),
  liveError: text('live_error'),
  excludedReason: text('excluded_reason'),
  seenAt: ts('seen_at').notNull().defaultNow(),
}, (t) => [index('waba_numbers_bm_ix').on(t.bm)]);
