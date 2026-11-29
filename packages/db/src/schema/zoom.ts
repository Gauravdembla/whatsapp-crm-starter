import { pgTable, uuid, text, integer, date, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { ts } from './_common.js';
import { contacts } from './contacts.js';

/**
 * One Zoom webinar, read from its tab ("W-03/10/26-Sat-(85336395759)") in the Zoom Fetch sheet.
 * status: synced | empty | failed. A tab is read again only when its row count changes.
 */
export const zoomWebinars = pgTable('zoom_webinars', {
  id: uuid('id').primaryKey(),
  sheetGid: integer('sheet_gid').notNull(),
  tabTitle: text('tab_title').notNull(),
  zoomId: text('zoom_id').notNull(),
  webinarDate: date('webinar_date', { mode: 'string' }).notNull(),
  topic: text('topic'),
  durationMinutes: integer('duration_minutes'),
  registrants: integer('registrants'),
  presents: integer('presents'),
  absentees: integer('absentees'),
  rows: integer('rows').notNull().default(0),
  tabRowCount: integer('tab_row_count').notNull().default(0),
  status: text('status').notNull(),
  error: text('error'),
  syncedAt: ts('synced_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('zoom_webinars_gid_uq').on(t.sheetGid),
  index('zoom_webinars_date_ix').on(sql`${t.webinarDate} desc`),
]);

/** One registrant row of a webinar tab, as written (no +91 added, names untouched), matched to a contact. */
export const zoomAttendance = pgTable('zoom_attendance', {
  id: uuid('id').primaryKey(),
  webinarId: uuid('webinar_id').notNull().references(() => zoomWebinars.id, { onDelete: 'cascade' }),
  rowNumber: integer('row_number').notNull(),
  name: text('name'),
  email: text('email'),
  phoneRaw: text('phone_raw'),
  phoneE164: text('phone_e164'),
  contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
  approval: text('approval'),
  present: integer('present').notNull().default(0),
  minutes: integer('minutes'),
  timePercent: integer('time_percent'),
  category: text('category'),
  leadSource: text('lead_source'),
  registrationStatus: text('registration_status'),
  webinarTag: text('webinar_tag'),
  utmSource: text('utm_source'),
  utmMedium: text('utm_medium'),
  utmCampaign: text('utm_campaign'),
  utmTerm: text('utm_term'),
  utmContent: text('utm_content'),
}, (t) => [
  uniqueIndex('zoom_attendance_row_uq').on(t.webinarId, t.rowNumber),
  index('zoom_attendance_contact_ix').on(t.contactId).where(sql`${t.contactId} is not null`),
  index('zoom_attendance_phone_ix').on(t.phoneE164).where(sql`${t.phoneE164} is not null`),
]);
