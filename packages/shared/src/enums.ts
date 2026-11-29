export const CONTACT_LIFECYCLES = ['lead', 'customer', 'webinar_lead'] as const;
export type ContactLifecycle = (typeof CONTACT_LIFECYCLES)[number];

export const CUSTOM_FIELD_TYPES = ['string', 'number', 'date', 'datetime', 'boolean'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_FIELD_STORAGES = ['column', 'jsonb'] as const;
export type CustomFieldStorage = (typeof CUSTOM_FIELD_STORAGES)[number];

export const USER_ROLES = ['admin', 'manager', 'agent'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACTOR_TYPES = ['user', 'api_key', 'system', 'legacy_import'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const CAMPAIGN_USAGE_KINDS = ['whatsapp_export', 'campaign_send', 'dtmf_legacy'] as const;
export type CampaignUsageKind = (typeof CAMPAIGN_USAGE_KINDS)[number];

export const ACTIVITY_TYPES = [
  'note_added', 'tag_added', 'tag_removed', 'field_changed', 'lifecycle_changed',
  'suppressed', 'unsuppressed', 'exported_to_campaign', 'imported', 'course_enrolled',
  'wa_message_status', 'wa_inbound', 'payment', 'custom',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/**
 * Per-message lifecycle events. A single 50k campaign emits up to 200k of these, so they are
 * spooled and delivered in batches (see `message_event_outbox`), never one delivery per event.
 */
export const MESSAGE_EVENTS = ['message.sent', 'message.delivered', 'message.read', 'message.failed', 'message.replied'] as const;
export type MessageEvent = (typeof MESSAGE_EVENTS)[number];

export const WEBHOOK_EVENTS = [
  'contact.created', 'contact.updated', 'contact.deleted', 'contact.lifecycle_changed',
  'contact.tag_applied', 'contact.tag_removed', 'contact.suppressed', 'contact.opted_out',
  'webinar.current_changed', 'campaign.started', 'campaign.completed', 'campaign.paused',
  'batch_run.ready', 'connection.error', 'payment.recorded',
  ...MESSAGE_EVENTS,
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const isMessageEvent = (t: WebhookEvent): t is MessageEvent => (MESSAGE_EVENTS as readonly string[]).includes(t);

export const DELIVERY_STATUSES = ['pending', 'success', 'failed', 'dead'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const PROVIDERS = ['meta_cloud', 'wateam'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const CONNECTION_STATUSES = ['active', 'paused', 'error'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'queued', 'running', 'paused', 'completed', 'cancelled'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_AUDIENCE_TYPES = ['batch', 'filter', 'all_fresh', 'contact_ids', 'parent_failed', 'phones', 'audience'] as const;
export type CampaignAudienceType = (typeof CAMPAIGN_AUDIENCE_TYPES)[number];

/** Audience-definition ordering, shared by batch runs and campaigns. */
export const AUDIENCE_ORDERS = ['oldest_first', 'newest_first', 'random'] as const;
export type AudienceOrder = (typeof AUDIENCE_ORDERS)[number];

/** The operator can change this per campaign; it is an advisory window, never a hard rule. */
export const DEFAULT_RECENTLY_CONTACTED_DAYS = 3;

/** What a typed WhatsApp reply says about the person's interest, judged by AI and correctable by staff. */
export const REPLY_INTERESTS = ['interested', 'not_interested', 'question', 'other'] as const;
export type ReplyInterest = (typeof REPLY_INTERESTS)[number];

export const AUDIENCE_ADVISORY_CODES = ['recently_contacted', 'already_registered_for_webinar', 'short_of_limit'] as const;
export type AudienceAdvisoryCode = (typeof AUDIENCE_ADVISORY_CODES)[number];

export const RECIPIENT_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled'] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];
/** Monotonic rank: a lower-rank status never overwrites a higher one. Terminal statuses are negative. */
export const RECIPIENT_STATUS_RANK: Record<RecipientStatus, number> = {
  queued: 0, sending: 1, sent: 2, delivered: 3, read: 4, failed: -1, skipped: -2, cancelled: -3,
};

export const MESSAGE_EVENT_STATUSES = ['sent', 'delivered', 'read', 'failed', 'deleted', 'warning'] as const;

export const BATCH_RUN_STATUSES = ['reserving', 'ready', 'exporting', 'exported', 'failed'] as const;
export const BATCH_STATUSES = ['ready', 'assigned', 'campaigned'] as const;

export const WEBINAR_ROLES = ['current', 'future', 'past'] as const;
export type WebinarRole = (typeof WEBINAR_ROLES)[number];

export const API_SCOPES = [
  'contacts:read', 'contacts:write', 'contacts:bulk', 'suppressions:write', 'tags:write',
  'custom_fields:write', 'campaigns:write', 'campaigns:read', 'connections:write',
  'webinars:read', 'exports:write', 'payments:read', 'payments:write', 'usage:write', 'all',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];
