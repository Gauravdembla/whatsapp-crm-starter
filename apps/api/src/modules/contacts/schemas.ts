import { z } from 'zod';
import { ACTIVITY_TYPES, CAMPAIGN_USAGE_KINDS, CONTACT_LIFECYCLES, RECIPIENT_STATUSES } from '@aoe/shared';
import { pageQuery } from '../../lib/pagination.js';
import { tagRef } from '../tags/schemas.js';
import { courseRef } from '../courses/schemas.js';

// ---------- filter DSL ----------
export const FILTER_OPS = [
  'eq', 'neq', 'in', 'not_in', 'contains', 'not_contains', 'starts_with', 'ends_with', 'is_empty', 'is_not_empty',
  'exists', 'not_exists', 'gt', 'gte', 'lt', 'lte', 'between', 'has_any', 'has_all', 'has_none',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];
export const CORE_FILTER_FIELDS = [
  'id', 'name', 'email', 'phone', 'lifecycle', 'tags', 'suppressed', 'wa_exported', 'wa_batch_label', 'last_wa_export_at', 'created_at', 'updated_at',
  // Engagement, from contact_message_stats. Counts default to 0 when a contact has never been messaged.
  'wa_sent', 'wa_delivered', 'wa_read', 'wa_failed', 'replied',
  'last_delivered_at', 'last_read_at', 'last_failed_at', 'last_replied_at',
  // What they replied — the quick-reply button label, or the text they typed.
  'reply_text',
  // Money. Totals count every payment on the contact, whatever its status.
  'payment_total', 'payment_count', 'last_payment_at', 'payment_product', 'payment_provider',
] as const;

export interface FilterCondition { field: string; op: FilterOp; value?: unknown }
export type FilterNode = { and: FilterNode[] } | { or: FilterNode[] } | FilterCondition;

export const filterCondition = z.object({ field: z.string().min(1).max(120), op: z.enum(FILTER_OPS), value: z.unknown().optional() });
export const filterNode: z.ZodType<FilterNode> = z.lazy(() => z.union([
  z.object({ and: z.array(filterNode).min(1).max(20) }),
  z.object({ or: z.array(filterNode).min(1).max(20) }),
  filterCondition,
]));
z.globalRegistry.add(filterNode, { id: 'ContactFilterNode' });

// ---------- DTOs ----------
export const customFieldValues = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
export const contactDto = z.object({
  id: z.string().uuid(), legacyId: z.string().nullable(), lifecycle: z.enum(CONTACT_LIFECYCLES),
  name: z.string().nullable(), email: z.string().nullable(),
  phone: z.string().nullable(), phoneLegacy: z.string().nullable(), phoneNational: z.string().nullable(), phoneCountry: z.string().nullable(), phoneIsMobile: z.boolean().nullable(),
  whatsapp: z.string().nullable(), whatsappLegacy: z.string().nullable(), personalisedAttachment: z.string().nullable(),
  tags: z.array(tagRef), customFields: customFieldValues,
  waExportCount: z.number(), lastWaExportAt: z.date().nullable(), waBatchLabel: z.string().nullable(),
  suppressed: z.boolean(), suppressedAt: z.date().nullable(), ownerId: z.string().uuid().nullable(),
  createdAt: z.date(), updatedAt: z.date(), deletedAt: z.date().nullable(),
});
export type ContactDto = z.infer<typeof contactDto>;

export const campaignUsageSummary = z.object({ count: z.number(), lastAt: z.date().nullable(), batchLabel: z.string().nullable() });
export const messageStatsDto = z.object({
  sent: z.number(), delivered: z.number(), read: z.number(), failed: z.number(),
  lastSentAt: z.date().nullable(), lastDeliveredAt: z.date().nullable(), lastReadAt: z.date().nullable(), lastFailedAt: z.date().nullable(),
  lastInboundAt: z.date().nullable(), lastCampaignId: z.string().uuid().nullable(),
});
export const contactDetailDto = contactDto.extend({ campaignUsage: campaignUsageSummary, messageStats: messageStatsDto.nullable() });
export type ContactDetailDto = z.infer<typeof contactDetailDto>;

export const pageInfoCounted = z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean(), count: z.number().nullable(), countIsExact: z.boolean() });
export const pagedContacts = z.object({ data: z.array(contactDto), pageInfo: pageInfoCounted });
export const pagedContactsPartial = z.object({ data: z.array(contactDto.partial()), pageInfo: pageInfoCounted });

// ---------- inputs ----------
const customFieldsInput = z.record(z.string().min(1).max(120), z.unknown());
const tagNames = z.array(z.string().trim().min(1).max(100)).max(100);
const lifecycle = z.enum(CONTACT_LIFECYCLES);
const name = z.string().trim().max(200);
const email = z.string().trim().max(320);
const phone = z.string().trim().max(40);

export const createContactBody = z.object({
  name: name.nullable().optional(), email: email.nullable().optional(), phone: phone.nullable().optional(), whatsapp: phone.nullable().optional(),
  lifecycle: lifecycle.optional(), personalisedAttachment: z.string().max(2000).nullable().optional(), ownerId: z.string().uuid().nullable().optional(),
  customFields: customFieldsInput.optional(), tags: tagNames.optional(),
});
export type CreateContactInput = z.infer<typeof createContactBody>;
export const createContactQuery = z.object({ upsert: z.stringbool().default(false), createUnknownFields: z.stringbool().default(false) });

export const patchContactBody = z.object({
  name: name.nullable().optional(), email: email.nullable().optional(), phone: phone.nullable().optional(), whatsapp: phone.nullable().optional(),
  lifecycle: lifecycle.optional(), personalisedAttachment: z.string().max(2000).nullable().optional(), ownerId: z.string().uuid().nullable().optional(),
  customFields: customFieldsInput.optional(),
  tags: z.object({ add: tagNames.optional(), remove: tagNames.optional() }).optional(),
});
export type PatchContactInput = z.infer<typeof patchContactBody>;
export const patchContactQuery = z.object({ createUnknownFields: z.stringbool().default(false) });

export const lookupQuery = z.object({ phone: phone.optional(), email: email.optional() });

export const SORTS = ['-created_at', 'created_at', 'name', '-name', 'email', '-email'] as const;
export type ContactSort = (typeof SORTS)[number];
export const COUNT_MODES = ['estimate', 'exact', 'none'] as const;
export type CountMode = (typeof COUNT_MODES)[number];

export const listContactsQuery = pageQuery.extend({
  lifecycle: lifecycle.optional(), q: z.string().trim().max(200).optional(), tag: z.string().trim().max(100).optional(),
  sort: z.enum(SORTS).default('-created_at'), count: z.enum(COUNT_MODES).default('estimate'),
});
export type ListContactsQuery = z.infer<typeof listContactsQuery>;

export const queryContactsBody = z.object({
  where: filterNode.optional(),
  cursor: z.string().optional(), limit: z.number().int().min(1).max(500).default(50),
  sort: z.enum(SORTS).default('-created_at'), count: z.enum(COUNT_MODES).default('estimate'),
  fields: z.array(z.string().min(1).max(120)).max(100).optional(),
});
export type QueryContactsInput = z.infer<typeof queryContactsBody>;

export const mergeResultDto = z.object({
  survivorId: z.string().uuid(),
  mergedId: z.string().uuid().describe('Now soft-deleted, carrying `merged_into` in its attributes'),
  moved: z.record(z.string(), z.number()).describe('Rows moved, per table'),
  filled: z.array(z.string()).describe('Fields on the survivor that changed to the authoritative record\'s values'),
  lifecycleChanged: z.boolean().describe('True when the duplicate was further along, e.g. a customer folded into a lead'),
  authority: z.string().uuid().describe('Whose details were kept: the record further along the lifecycle, so a customer over a lead'),
});

export const setTagsBody = z.object({ tags: tagNames });
export const tagsResponse = z.object({ tags: z.array(tagRef) });

// ---------- sub-resources ----------
export const noteDto = z.object({ id: z.string().uuid(), contactId: z.string().uuid(), body: z.string(), pinned: z.boolean(), createdBy: z.string().uuid().nullable(), createdAt: z.date(), updatedAt: z.date() });
export const createNoteBody = z.object({ body: z.string().trim().min(1).max(10_000), pinned: z.boolean().default(false) });
export const patchNoteBody = z.object({ body: z.string().trim().min(1).max(10_000).optional(), pinned: z.boolean().optional() });

export const activityDto = z.object({
  id: z.number(), contactId: z.string().uuid(), type: z.enum(ACTIVITY_TYPES), title: z.string(), description: z.string().nullable(),
  data: z.record(z.string(), z.unknown()).nullable(), actorType: z.string(), actorId: z.string().uuid().nullable(), occurredAt: z.date(),
});
export const listActivitiesQuery = pageQuery.extend({ type: z.enum(ACTIVITY_TYPES).optional() });
export const createActivityBody = z.object({
  title: z.string().trim().min(1).max(200), description: z.string().max(5000).nullable().optional(),
  data: z.record(z.string(), z.unknown()).nullable().optional(), occurredAt: z.coerce.date().optional(),
});

/** One WhatsApp message to this contact, whether this CRM sent it or another tool did. */
export const MESSAGE_ROW_STATUSES = [...RECIPIENT_STATUSES, 'received'] as const;
export const contactMessageDto = z.object({
  id: z.string().describe('`campaign:<n>`, `external:<n>` or `inbound:<n>` — stable, not a uuid'),
  source: z.enum(['campaign', 'external', 'inbound'])
    .describe('`external` was sent outside this CRM and learned from a status callback; `inbound` is the contact replying'),
  direction: z.enum(['outbound', 'inbound']),
  wamid: z.string().nullable(),
  text: z.string().nullable().describe('What the contact sent — the button label for a quick reply. Null for outbound rows.'),
  status: z.enum(MESSAGE_ROW_STATUSES).describe('`received` for an inbound reply'),
  campaignId: z.string().uuid().nullable(),
  campaignName: z.string().nullable().describe("For an external message, whatever label the sender put in its own tracking blob"),
  templateName: z.string().nullable(),
  providerRef: z.string().nullable().describe("The sender's own reference — wa.team calls it queue_id"),
  sentAt: z.date().nullable(), deliveredAt: z.date().nullable(), readAt: z.date().nullable(), failedAt: z.date().nullable(),
  errorCode: z.number().nullable(), errorTitle: z.string().nullable(), errorDetail: z.string().nullable(),
  lastEventAt: z.date(),
});
export type ContactMessageDto = z.infer<typeof contactMessageDto>;

export const enrolmentDto = z.object({
  id: z.string().uuid(), contactId: z.string().uuid(), course: courseRef, status: z.string(), enrolledAt: z.date(), completedAt: z.date().nullable(),
  source: z.string().nullable(), externalRef: z.string().nullable(),
});
export const createEnrolmentBody = z.object({
  courseId: z.string().uuid(), status: z.string().trim().min(1).max(50).default('enrolled'), enrolledAt: z.coerce.date().optional(),
  completedAt: z.coerce.date().nullable().optional(), source: z.string().max(100).nullable().optional(), externalRef: z.string().max(200).nullable().optional(),
});

const score = z.number().int().min(0).max(10).nullable();
export const personalInformationDto = z.object({
  contactId: z.string().uuid(), onWhatsapp: z.boolean().nullable(), hubLoggedIn: z.boolean().nullable(), inTelegramGroup: z.boolean().nullable(),
  health: score, money: score, career: score, relationship: score, emotion: score, spirituality: score,
  remark: z.string().nullable(), updatedBy: z.string().uuid().nullable(), updatedAt: z.date().nullable(),
});
export const putPersonalInformationBody = personalInformationDto.omit({ contactId: true, updatedBy: true, updatedAt: true }).partial();

// ---------- campaign usage ----------
export const campaignUsageRow = z.object({
  id: z.number(), kind: z.enum(CAMPAIGN_USAGE_KINDS), batchLabel: z.string().nullable(), exportBatchId: z.string().uuid().nullable(),
  campaignId: z.string().uuid().nullable(), usedAt: z.date(),
  wabaNumber: z.string().nullable().describe('The WABA number whose message reached this person for this send (from WhatsApp delivery data); "id …" when the number is not a CRM sender'),
  wabaQualityRating: z.string().nullable().describe("That number's rating on the day, from the Sender log"),
  wabaMessagingLimit: z.string().nullable(),
});
export const campaignUsageResponse = z.object({ summary: campaignUsageSummary, rows: z.array(campaignUsageRow) });
export const markUsageBody = z.object({
  phones: z.array(z.string().trim().min(1).max(40)).min(1).max(50_000),
  batchLabel: z.string().trim().min(1).max(100),
  kind: z.enum(CAMPAIGN_USAGE_KINDS).default('whatsapp_export'),
  usedAt: z.coerce.date().optional(),
});
export const markUsageResponse = z.object({ updated: z.number(), notFound: z.array(z.string()), notFoundCount: z.number() });
export const resetUsageBody = z.object({ batchLabel: z.string().trim().min(1).max(100) });
export const resetUsageResponse = z.object({ deleted: z.number(), contactsUpdated: z.number() });
export const freshCountResponse = z.object({ count: z.number(), countIsExact: z.boolean() });
