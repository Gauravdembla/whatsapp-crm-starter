import { z } from 'zod';

export const MAX_PHONES = 5_000;
const phones = z.array(z.string().trim().max(40)).min(1).max(MAX_PHONES).describe(`Numbers as written in the sheet, up to ${MAX_PHONES.toLocaleString('en-IN')} per call; never altered, only matched; an empty or junk cell comes back as invalid`);

export const USAGE_STATUSES = ['ok', 'unsubscribed', 'customer', 'not_in_crm', 'invalid'] as const;

export const usageLookupBody = z.object({ phones });

export const usageLookupRow = z.object({
  phone: z.string().describe('Exactly as sent'),
  status: z.enum(USAGE_STATUSES).describe('ok = a lead you may message; unsubscribed and customer are to be skipped; not_in_crm = no contact with this number; invalid = not a phone number'),
  name: z.string().nullable(),
  leadSource: z.string().nullable(),
  lastSentAt: z.date().nullable().describe('The last time this person was in a batch or was sent a WhatsApp message through the CRM'),
  lastLabel: z.string().nullable().describe('The batch or campaign label of that last send'),
  sendsLast30Days: z.number(),
  lastWabaNumber: z.string().nullable().describe('The WABA number whose message last reached this person (from WhatsApp delivery data)'),
});

export const usageLookupResponse = z.object({
  rows: z.array(usageLookupRow),
  counts: z.object({ ok: z.number(), unsubscribed: z.number(), customer: z.number(), notInCrm: z.number(), invalid: z.number() }),
});

export const usageMarkBody = z.object({
  phones,
  label: z.string().trim().min(1).max(120).describe('The campaign or batch label, e.g. "02-10-2026 - 11 AM"'),
  sentAt: z.coerce.date().optional().describe('When the campaign went out; now when left out'),
});

export const usageMarkResponse = z.object({
  marked: z.number().describe('People stamped with this send'),
  alreadyMarked: z.number().describe('Already had this label on this day, left as they were'),
  unsubscribed: z.number().describe('Matched an unsubscribed contact: stamped anyway so the record is true, but flagged'),
  notInCrm: z.number(),
  invalid: z.number(),
  unsubscribedPhones: z.array(z.string()).describe('So the sheet can show which numbers should not have been sent'),
});
