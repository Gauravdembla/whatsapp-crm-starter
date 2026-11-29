-- 0001_init.sql — WhatsApp Campaign CRM initial schema (generated from Drizzle + hand-written extras)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gin;

CREATE TYPE "public"."activity_type" AS ENUM('note_added', 'tag_added', 'tag_removed', 'field_changed', 'lifecycle_changed', 'suppressed', 'unsuppressed', 'exported_to_campaign', 'imported', 'course_enrolled', 'wa_message_status', 'wa_inbound', 'custom');
CREATE TYPE "public"."actor_type" AS ENUM('user', 'api_key', 'system', 'legacy_import');
CREATE TYPE "public"."batch_run_status" AS ENUM('reserving', 'ready', 'exporting', 'exported', 'failed');
CREATE TYPE "public"."batch_status" AS ENUM('ready', 'assigned', 'campaigned');
CREATE TYPE "public"."campaign_audience_type" AS ENUM('batch', 'filter', 'all_fresh', 'contact_ids', 'parent_failed', 'phones');
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'scheduled', 'queued', 'running', 'paused', 'completed', 'cancelled');
CREATE TYPE "public"."campaign_usage_kind" AS ENUM('whatsapp_export', 'campaign_send', 'dtmf_legacy');
CREATE TYPE "public"."connection_status" AS ENUM('active', 'paused', 'error');
CREATE TYPE "public"."contact_lifecycle" AS ENUM('lead', 'customer', 'webinar_lead');
CREATE TYPE "public"."custom_field_storage" AS ENUM('column', 'jsonb');
CREATE TYPE "public"."custom_field_type" AS ENUM('string', 'number', 'date', 'datetime', 'boolean');
CREATE TYPE "public"."delivery_status" AS ENUM('pending', 'success', 'failed', 'dead');
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled');
CREATE TYPE "public"."provider" AS ENUM('meta_cloud', 'wateam');
CREATE TYPE "public"."recipient_status" AS ENUM('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled');
CREATE TYPE "public"."user_role" AS ENUM('admin', 'manager', 'agent');
CREATE TYPE "public"."webhook_event" AS ENUM('contact.created', 'contact.updated', 'contact.deleted', 'contact.lifecycle_changed', 'contact.tag_applied', 'contact.tag_removed', 'contact.suppressed', 'contact.opted_out', 'webinar.current_changed', 'campaign.started', 'campaign.completed', 'campaign.paused', 'batch_run.ready', 'connection.error');
CREATE TYPE "public"."webinar_role" AS ENUM('current', 'future', 'past');
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"key_hash" "bytea" NOT NULL,
	"scopes" text[] NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"rate_limit_per_min" integer DEFAULT 600 NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_legacy_id_unique" UNIQUE("legacy_id"),
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);

CREATE TABLE "password_reset_tokens" (
	"token_hash" "bytea" PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"refresh_token_hash" "bytea" NOT NULL,
	"family_id" uuid NOT NULL,
	"user_agent" text,
	"ip" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"replaced_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "sessions_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"email" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"phone_e164" text,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'agent' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"password_changed_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "courses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"name" text NOT NULL,
	"code" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courses_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "custom_field_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"key" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"type" "custom_field_type" DEFAULT 'string' NOT NULL,
	"storage" "custom_field_storage" DEFAULT 'jsonb' NOT NULL,
	"column_name" text,
	"show_in_table" boolean DEFAULT false NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_sensitive" boolean DEFAULT false NOT NULL,
	"options" jsonb,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "custom_field_definitions_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"name" text NOT NULL,
	"name_normalized" text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "activities" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "activities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"contact_id" uuid NOT NULL,
	"type" "activity_type" NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"data" jsonb,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "contact_campaign_usage" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "contact_campaign_usage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"contact_id" uuid NOT NULL,
	"kind" "campaign_usage_kind" NOT NULL,
	"batch_label" text,
	"export_batch_id" uuid,
	"campaign_id" uuid,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "contact_message_stats" (
	"contact_id" uuid PRIMARY KEY NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"read" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"last_delivered_at" timestamp with time zone,
	"last_read_at" timestamp with time zone,
	"last_failed_at" timestamp with time zone,
	"last_inbound_at" timestamp with time zone,
	"last_campaign_id" uuid
);

CREATE TABLE "contact_tags" (
	"contact_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_by_actor" "actor_type",
	"applied_by_id" uuid,
	CONSTRAINT "contact_tags_contact_id_tag_id_pk" PRIMARY KEY("contact_id","tag_id")
);

CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"lifecycle" "contact_lifecycle" DEFAULT 'lead' NOT NULL,
	"name" text,
	"email" text,
	"email_raw" text,
	"phone_e164" text,
	"phone_national" text,
	"phone_country" char(2),
	"phone_is_mobile" boolean,
	"phone_raw" text,
	"whatsapp_e164" text,
	"whatsapp_raw" text,
	"personalised_attachment" text,
	"lead_source" text,
	"primary_lead_source" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"utm_content" text,
	"utm_term" text,
	"clid_type" text,
	"clid_value" text,
	"agency" text,
	"city" text,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"wa_export_count" integer DEFAULT 0 NOT NULL,
	"last_wa_export_at" timestamp with time zone,
	"wa_batch_label" text,
	"suppressed_at" timestamp with time zone,
	"owner_id" uuid,
	"search_text" text GENERATED ALWAYS AS (coalesce(name,'') || ' ' || coalesce(email,'') || ' ' || coalesce(phone_national,'')) STORED,
	"created_by_actor" "actor_type",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "contacts_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "enrolments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"contact_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"status" text DEFAULT 'enrolled' NOT NULL,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"source" text,
	"external_ref" text
);

CREATE TABLE "export_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"label_prefix" text,
	"label_suffix" text,
	"requested_count" integer,
	"batch_size" integer,
	"total_exported" integer,
	"destination" text NOT NULL,
	"sheet_id" text,
	"sheet_tab" text,
	"job_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"contact_id" uuid NOT NULL,
	"body" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notes_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "personal_information" (
	"contact_id" uuid PRIMARY KEY NOT NULL,
	"on_whatsapp" boolean,
	"hub_logged_in" boolean,
	"in_telegram_group" boolean,
	"health" smallint,
	"money" smallint,
	"career" smallint,
	"relationship" smallint,
	"emotion" smallint,
	"spirituality" smallint,
	"remark" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pi_scores_chk" CHECK (coalesce("personal_information"."health",0) between 0 and 10 and coalesce("personal_information"."money",0) between 0 and 10 and coalesce("personal_information"."career",0) between 0 and 10 and coalesce("personal_information"."relationship",0) between 0 and 10 and coalesce("personal_information"."emotion",0) between 0 and 10 and coalesce("personal_information"."spirituality",0) between 0 and 10)
);

CREATE TABLE "suppressions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"phone_e164" text,
	"phone_national" text,
	"email" text,
	"contact_id" uuid,
	"reason" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"snapshot" jsonb,
	"created_by_actor" "actor_type",
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppressions_legacy_id_unique" UNIQUE("legacy_id"),
	CONSTRAINT "suppressions_key_chk" CHECK ("suppressions"."phone_e164" is not null or "suppressions"."email" is not null)
);

CREATE TABLE "campaign_recipients" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "campaign_recipients_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"campaign_id" uuid NOT NULL,
	"contact_id" uuid,
	"phone_e164" text NOT NULL,
	"name" text,
	"email" text,
	"merge_context" jsonb,
	"status" "recipient_status" DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"wamid" text,
	"error_code" integer,
	"error_title" text,
	"error_detail" text,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "campaign_stats" (
	"campaign_id" uuid PRIMARY KEY NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"queued" integer DEFAULT 0 NOT NULL,
	"sending" integer DEFAULT 0 NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"read" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"first_sent_at" timestamp with time zone,
	"last_event_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"template_id" uuid,
	"template_snapshot" jsonb,
	"body_params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"header_param" jsonb,
	"button_params" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"audience_type" "campaign_audience_type" NOT NULL,
	"audience_ref" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schedule_type" text DEFAULT 'immediate' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"pause_reason" text,
	"parent_campaign_id" uuid,
	"batch_id" uuid,
	"source" text DEFAULT 'ui' NOT NULL,
	"api_key_id" uuid,
	"idempotency_key" text,
	"schedule_job_id" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "campaigns_name_unique" UNIQUE("name")
);

CREATE TABLE "inbound_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "inbound_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"connection_id" uuid,
	"contact_id" uuid,
	"wamid" text NOT NULL,
	"from_phone" text NOT NULL,
	"type" text NOT NULL,
	"text_body" text,
	"payload" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_opt_out" boolean DEFAULT false NOT NULL,
	"handled_at" timestamp with time zone,
	CONSTRAINT "inbound_messages_wamid_unique" UNIQUE("wamid")
);

CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"sha256" text NOT NULL,
	"mime" text,
	"meta_media_id" text,
	"uploaded_at" timestamp with time zone,
	"expires_at" timestamp with time zone
);

CREATE TABLE "message_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "message_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"recipient_id" bigint,
	"wamid" text NOT NULL,
	"status" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_code" integer,
	"error_title" text,
	"error_message" text,
	"error_details" text,
	"conversation_id" text,
	"conversation_origin" text,
	"pricing_category" text,
	"billable" boolean,
	"raw" jsonb
);

CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"meta_template_id" text NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"category" text,
	"status" text NOT NULL,
	"components" jsonb NOT NULL,
	"header_format" text DEFAULT 'NONE' NOT NULL,
	"header_text" text,
	"body_text" text,
	"footer_text" text,
	"body_param_count" integer DEFAULT 0 NOT NULL,
	"header_param_count" integer DEFAULT 0 NOT NULL,
	"param_style" text DEFAULT 'positional' NOT NULL,
	"buttons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);

CREATE TABLE "meta_apps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"app_id" text,
	"app_secret_enc" "bytea",
	"verify_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meta_apps_slug_unique" UNIQUE("slug")
);

CREATE TABLE "webhook_inbox" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "webhook_inbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"app_slug" text,
	"waba_id" text,
	"phone_number_id" text,
	"signature_valid" boolean DEFAULT false NOT NULL,
	"payload" jsonb NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"attempts" smallint DEFAULT 0 NOT NULL
);

CREATE TABLE "whatsapp_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" char(24),
	"provider" "provider" DEFAULT 'meta_cloud' NOT NULL,
	"meta_app_id" uuid,
	"name" text NOT NULL,
	"phone_number_id" text NOT NULL,
	"waba_id" text,
	"display_phone" text,
	"business_manager_id" text,
	"graph_version" text DEFAULT 'v21.0' NOT NULL,
	"api_base_url" text,
	"access_token_enc" "bytea" NOT NULL,
	"crm_api_key_enc" "bytea",
	"rate_per_sec" integer DEFAULT 9 NOT NULL,
	"send_concurrency" integer DEFAULT 6 NOT NULL,
	"daily_limit" integer,
	"messaging_tier" text,
	"quality_rating" text,
	"name_status" text,
	"status" "connection_status" DEFAULT 'active' NOT NULL,
	"paused_until" timestamp with time zone,
	"last_error" text,
	"last_health_at" timestamp with time zone,
	"templates_synced_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "whatsapp_connections_legacy_id_unique" UNIQUE("legacy_id"),
	CONSTRAINT "whatsapp_connections_name_unique" UNIQUE("name")
);

CREATE TABLE "batch_members" (
	"batch_id" uuid NOT NULL,
	"contact_id" uuid,
	"phone_e164" text NOT NULL,
	"name" text,
	"email" text,
	CONSTRAINT "batch_members_batch_id_phone_e164_pk" PRIMARY KEY("batch_id","phone_e164")
);

CREATE TABLE "batch_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text DEFAULT 'fresh' NOT NULL,
	"requested_count" integer,
	"batch_size" integer NOT NULL,
	"label_prefix" text,
	"label_suffix" text,
	"run_label" text,
	"status" "batch_run_status" DEFAULT 'reserving' NOT NULL,
	"export_target" text DEFAULT 'none' NOT NULL,
	"sheet_spreadsheet_id" text,
	"sheet_tab" text,
	"export_id" uuid,
	"reserved_count" integer DEFAULT 0 NOT NULL,
	"job_id" text,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);

CREATE TABLE "batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"label" text NOT NULL,
	"member_count" integer DEFAULT 0 NOT NULL,
	"connection_id" uuid,
	"campaign_id" uuid,
	"status" "batch_status" DEFAULT 'ready' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "batches_label_unique" UNIQUE("label")
);

CREATE TABLE "webinar_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "webinar_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"webinar_id" uuid NOT NULL,
	"action" text NOT NULL,
	"snapshot" jsonb,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "webinar_tag_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"prefix_format" text DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"suffix" text DEFAULT '' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "webinars" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" text,
	"program_code" text NOT NULL,
	"role" "webinar_role" DEFAULT 'future' NOT NULL,
	"webinar_id" text,
	"program_name" text,
	"event_type" text,
	"duration" text,
	"template" text,
	"wa_group_link" text,
	"wa_group_name" text,
	"registration_link" text,
	"joining_link" text,
	"starts_at" timestamp with time zone,
	"tz" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"day_label" text,
	"date_label" text,
	"time_label" text,
	"tag" text,
	"tag_locked" boolean DEFAULT false NOT NULL,
	"tag_rule_id" uuid,
	"transition_at" timestamp with time zone,
	"successor_id" uuid,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"transition_job_id" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webinars_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "domain_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "domain_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"event_id" uuid NOT NULL,
	"type" "webhook_event" NOT NULL,
	"aggregate_type" text,
	"aggregate_id" text,
	"payload" jsonb NOT NULL,
	"actor_type" "actor_type",
	"actor_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_events_event_id_unique" UNIQUE("event_id")
);

CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_type" "webhook_event" NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"response_status" integer,
	"response_body" text,
	"duration_ms" integer,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);

CREATE TABLE "webhook_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"legacy_id" text,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"secret_enc" "bytea" NOT NULL,
	"events" "webhook_event"[] NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"headers" jsonb,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_subscriptions_legacy_id_unique" UNIQUE("legacy_id")
);

CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor_type" "actor_type" NOT NULL,
	"actor_id" uuid,
	"actor_label" text,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"changes" jsonb,
	"request_id" text,
	"ip" text,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "contact_counts" (
	"lifecycle" text PRIMARY KEY NOT NULL,
	"count" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "exports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"job_id" uuid,
	"file_path" text,
	"row_count" integer,
	"params" jsonb,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone
);

CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid,
	"file_path" text NOT NULL,
	"original_filename" text,
	"size_bytes" bigint,
	"row_count_estimate" integer,
	"headers" text[] NOT NULL,
	"sample_rows" jsonb NOT NULL,
	"mapping" jsonb,
	"options" jsonb,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"inserted" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"errored" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);

CREATE TABLE "import_row_errors" (
	"import_job_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"error_code" text NOT NULL,
	"message" text,
	CONSTRAINT "import_row_errors_import_job_id_row_number_pk" PRIMARY KEY("import_job_id","row_number")
);

CREATE TABLE "integration_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_enc" "bytea",
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"params" jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"total" integer,
	"processed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);

CREATE TABLE "migration_quarantine" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "migration_quarantine_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"legacy_collection" text NOT NULL,
	"legacy_id" char(24) NOT NULL,
	"reason" text NOT NULL,
	"raw" jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "migration_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "activities" ADD CONSTRAINT "activities_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "contact_campaign_usage" ADD CONSTRAINT "contact_campaign_usage_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "contact_campaign_usage" ADD CONSTRAINT "contact_campaign_usage_export_batch_id_export_batches_id_fk" FOREIGN KEY ("export_batch_id") REFERENCES "public"."export_batches"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "contact_message_stats" ADD CONSTRAINT "contact_message_stats_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "contact_tags" ADD CONSTRAINT "contact_tags_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "contact_tags" ADD CONSTRAINT "contact_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "enrolments" ADD CONSTRAINT "enrolments_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "enrolments" ADD CONSTRAINT "enrolments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "export_batches" ADD CONSTRAINT "export_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "notes" ADD CONSTRAINT "notes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "notes" ADD CONSTRAINT "notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "personal_information" ADD CONSTRAINT "personal_information_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "campaign_stats" ADD CONSTRAINT "campaign_stats_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_connection_id_whatsapp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."whatsapp_connections"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_template_id_message_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."message_templates"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_connection_id_whatsapp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."whatsapp_connections"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inbound_messages" ADD CONSTRAINT "inbound_messages_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_connection_id_whatsapp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."whatsapp_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_recipient_id_campaign_recipients_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."campaign_recipients"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_connection_id_whatsapp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."whatsapp_connections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_meta_app_id_meta_apps_id_fk" FOREIGN KEY ("meta_app_id") REFERENCES "public"."meta_apps"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "batch_members" ADD CONSTRAINT "batch_members_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "batch_members" ADD CONSTRAINT "batch_members_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "batch_runs" ADD CONSTRAINT "batch_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "batches" ADD CONSTRAINT "batches_run_id_batch_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."batch_runs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "batches" ADD CONSTRAINT "batches_connection_id_whatsapp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."whatsapp_connections"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "batches" ADD CONSTRAINT "batches_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "webinar_history" ADD CONSTRAINT "webinar_history_webinar_id_webinars_id_fk" FOREIGN KEY ("webinar_id") REFERENCES "public"."webinars"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "webinars" ADD CONSTRAINT "webinars_tag_rule_id_webinar_tag_rules_id_fk" FOREIGN KEY ("tag_rule_id") REFERENCES "public"."webinar_tag_rules"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "webinars" ADD CONSTRAINT "webinars_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_subscription_id_webhook_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."webhook_subscriptions"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "webhook_subscriptions" ADD CONSTRAINT "webhook_subscriptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "exports" ADD CONSTRAINT "exports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "import_row_errors" ADD CONSTRAINT "import_row_errors_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
CREATE INDEX "sessions_user_ix" ON "sessions" USING btree ("user_id") WHERE "sessions"."revoked_at" is null;
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email"));
CREATE UNIQUE INDEX "courses_name_uq" ON "courses" USING btree (lower("name"));
CREATE UNIQUE INDEX "cfd_key_uq" ON "custom_field_definitions" USING btree ("key");
CREATE UNIQUE INDEX "cfd_label_uq" ON "custom_field_definitions" USING btree (lower("label")) WHERE "custom_field_definitions"."archived_at" is null;
CREATE UNIQUE INDEX "cfd_column_uq" ON "custom_field_definitions" USING btree ("column_name") WHERE "custom_field_definitions"."column_name" is not null;
CREATE UNIQUE INDEX "tags_name_uq" ON "tags" USING btree ("name_normalized");
CREATE INDEX "activities_contact_ix" ON "activities" USING btree ("contact_id","occurred_at" desc);
CREATE INDEX "ccu_contact_ix" ON "contact_campaign_usage" USING btree ("contact_id","used_at" desc);
CREATE INDEX "ccu_batch_ix" ON "contact_campaign_usage" USING btree ("batch_label") WHERE "contact_campaign_usage"."batch_label" is not null;
CREATE UNIQUE INDEX "ccu_dedupe_uq" ON "contact_campaign_usage" USING btree ("contact_id","kind",coalesce("batch_label", ''),"used_at");
CREATE INDEX "contact_tags_tag_ix" ON "contact_tags" USING btree ("tag_id","contact_id");
CREATE UNIQUE INDEX "contacts_email_uq" ON "contacts" USING btree ("email") WHERE "contacts"."email" is not null and "contacts"."deleted_at" is null;
CREATE UNIQUE INDEX "contacts_phone_uq" ON "contacts" USING btree ("phone_e164") WHERE "contacts"."phone_e164" is not null and "contacts"."deleted_at" is null;
CREATE INDEX "contacts_whatsapp_ix" ON "contacts" USING btree ("whatsapp_e164") WHERE "contacts"."whatsapp_e164" is not null;
CREATE INDEX "contacts_phone_nat_ix" ON "contacts" USING btree ("phone_national" text_pattern_ops);
CREATE INDEX "contacts_list_ix" ON "contacts" USING btree ("lifecycle","created_at" desc,"id" desc) WHERE "contacts"."deleted_at" is null;
CREATE INDEX "contacts_fresh_ix" ON "contacts" USING btree ("created_at","id") WHERE "contacts"."lifecycle" = 'lead' and "contacts"."deleted_at" is null and "contacts"."suppressed_at" is null and "contacts"."last_wa_export_at" is null and "contacts"."phone_e164" is not null;
CREATE INDEX "contacts_wa_batch_ix" ON "contacts" USING btree ("wa_batch_label") WHERE "contacts"."wa_batch_label" is not null;
CREATE INDEX "contacts_search_trgm" ON "contacts" USING gin ("search_text" gin_trgm_ops);
CREATE INDEX "contacts_email_pattern_ix" ON "contacts" USING btree ("email" text_pattern_ops);
CREATE INDEX "contacts_name_pattern_ix" ON "contacts" USING btree (lower("name") text_pattern_ops);
CREATE INDEX "contacts_lead_source_ix" ON "contacts" USING btree ("lead_source") WHERE "contacts"."lead_source" is not null;
CREATE INDEX "contacts_utm_campaign_ix" ON "contacts" USING btree ("utm_campaign") WHERE "contacts"."utm_campaign" is not null;
CREATE INDEX "contacts_agency_ix" ON "contacts" USING btree ("agency") WHERE "contacts"."agency" is not null;
CREATE INDEX "contacts_city_ix" ON "contacts" USING btree ("city") WHERE "contacts"."city" is not null;
CREATE INDEX "contacts_attributes_gin" ON "contacts" USING gin ("attributes");
CREATE INDEX "contacts_owner_ix" ON "contacts" USING btree ("owner_id") WHERE "contacts"."owner_id" is not null;
CREATE UNIQUE INDEX "enrolments_uq" ON "enrolments" USING btree ("contact_id","course_id");
CREATE INDEX "enrolments_course_ix" ON "enrolments" USING btree ("course_id");
CREATE INDEX "notes_contact_ix" ON "notes" USING btree ("contact_id","created_at" desc);
CREATE UNIQUE INDEX "suppressions_phone_uq" ON "suppressions" USING btree ("phone_e164") WHERE "suppressions"."phone_e164" is not null;
CREATE UNIQUE INDEX "suppressions_email_uq" ON "suppressions" USING btree ("email") WHERE "suppressions"."email" is not null;
CREATE INDEX "suppressions_phone_nat_ix" ON "suppressions" USING btree ("phone_national");
CREATE UNIQUE INDEX "cr_campaign_phone_uq" ON "campaign_recipients" USING btree ("campaign_id","phone_e164");
CREATE UNIQUE INDEX "cr_wamid_uq" ON "campaign_recipients" USING btree ("wamid") WHERE "campaign_recipients"."wamid" is not null;
CREATE INDEX "cr_claim_ix" ON "campaign_recipients" USING btree ("campaign_id","status","id");
CREATE INDEX "cr_error_ix" ON "campaign_recipients" USING btree ("campaign_id","error_code") WHERE "campaign_recipients"."status" = 'failed';
CREATE INDEX "cr_contact_ix" ON "campaign_recipients" USING btree ("contact_id","id" desc) WHERE "campaign_recipients"."contact_id" is not null;
CREATE INDEX "cr_sending_ix" ON "campaign_recipients" USING btree ("claimed_at") WHERE "campaign_recipients"."status" = 'sending';
CREATE INDEX "campaigns_status_ix" ON "campaigns" USING btree ("status","scheduled_at");
CREATE INDEX "campaigns_created_ix" ON "campaigns" USING btree ("created_at" desc);
CREATE INDEX "campaigns_conn_ix" ON "campaigns" USING btree ("connection_id","status");
CREATE UNIQUE INDEX "campaigns_idem_uq" ON "campaigns" USING btree ("api_key_id","idempotency_key") WHERE "campaigns"."idempotency_key" is not null;
CREATE INDEX "inbound_contact_ix" ON "inbound_messages" USING btree ("contact_id","received_at" desc);
CREATE INDEX "inbound_conn_ix" ON "inbound_messages" USING btree ("connection_id","received_at" desc);
CREATE UNIQUE INDEX "media_assets_uq" ON "media_assets" USING btree ("connection_id","sha256");
CREATE UNIQUE INDEX "msg_events_uq" ON "message_events" USING btree ("wamid","status");
CREATE INDEX "msg_events_recipient_ix" ON "message_events" USING btree ("recipient_id","occurred_at");
CREATE UNIQUE INDEX "msg_tpl_uq" ON "message_templates" USING btree ("connection_id","meta_template_id");
CREATE INDEX "msg_tpl_conn_ix" ON "message_templates" USING btree ("connection_id","status","name");
CREATE INDEX "webhook_inbox_pending_ix" ON "webhook_inbox" USING btree ("id") WHERE "webhook_inbox"."processed_at" is null;
CREATE UNIQUE INDEX "wa_conn_phone_uq" ON "whatsapp_connections" USING btree ("phone_number_id") WHERE "whatsapp_connections"."deleted_at" is null;
CREATE INDEX "wa_conn_status_ix" ON "whatsapp_connections" USING btree ("status");
CREATE INDEX "batch_members_contact_ix" ON "batch_members" USING btree ("contact_id");
CREATE UNIQUE INDEX "batches_run_seq_uq" ON "batches" USING btree ("run_id","seq");
CREATE INDEX "batches_status_ix" ON "batches" USING btree ("status");
CREATE INDEX "webinar_history_ix" ON "webinar_history" USING btree ("webinar_id","at" desc);
CREATE UNIQUE INDEX "webinars_current_uq" ON "webinars" USING btree ("program_code") WHERE "webinars"."role" = 'current';
CREATE UNIQUE INDEX "webinars_webinar_id_uq" ON "webinars" USING btree ("webinar_id") WHERE "webinars"."webinar_id" is not null;
CREATE INDEX "webinars_role_ix" ON "webinars" USING btree ("role","transition_at");
CREATE INDEX "domain_events_time_ix" ON "domain_events" USING btree ("occurred_at");
CREATE INDEX "domain_events_type_ix" ON "domain_events" USING btree ("type","occurred_at" desc);
CREATE INDEX "wd_pending_ix" ON "webhook_deliveries" USING btree ("next_attempt_at") WHERE "webhook_deliveries"."status" in ('pending','failed');
CREATE INDEX "wd_sub_ix" ON "webhook_deliveries" USING btree ("subscription_id","created_at" desc);
CREATE INDEX "audit_entity_ix" ON "audit_log" USING btree ("entity_type","entity_id","created_at" desc);
CREATE INDEX "audit_actor_ix" ON "audit_log" USING btree ("actor_id","created_at" desc);
CREATE INDEX "audit_time_ix" ON "audit_log" USING btree ("created_at" desc);
CREATE INDEX "jobs_status_ix" ON "jobs" USING btree ("status","created_at" desc);
CREATE UNIQUE INDEX "mq_uq" ON "migration_quarantine" USING btree ("legacy_collection","legacy_id","reason");
-- ---------------------------------------------------------------------------
-- Hand-written extras: triggers, functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','tags','custom_field_definitions','courses','contacts','notes','meta_apps',
    'whatsapp_connections','campaigns','campaign_stats','webinar_tag_rules','webinars','webhook_subscriptions']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;

-- Recipient status rank: monotonic; terminal states negative.
CREATE OR REPLACE FUNCTION recipient_status_rank(s recipient_status) RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE s
    WHEN 'queued' THEN 0 WHEN 'sending' THEN 1 WHEN 'sent' THEN 2 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4
    WHEN 'failed' THEN -1 WHEN 'skipped' THEN -2 WHEN 'cancelled' THEN -3 END
$$;

-- campaign_stats + contact_message_stats maintained by statement-level triggers on campaign_recipients.
CREATE OR REPLACE FUNCTION apply_recipient_inserts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO campaign_stats (campaign_id, total, queued, skipped, cancelled)
  SELECT campaign_id, count(*),
         count(*) FILTER (WHERE status = 'queued'),
         count(*) FILTER (WHERE status = 'skipped'),
         count(*) FILTER (WHERE status = 'cancelled')
  FROM n GROUP BY campaign_id
  ON CONFLICT (campaign_id) DO UPDATE SET
    total = campaign_stats.total + EXCLUDED.total,
    queued = campaign_stats.queued + EXCLUDED.queued,
    skipped = campaign_stats.skipped + EXCLUDED.skipped,
    cancelled = campaign_stats.cancelled + EXCLUDED.cancelled,
    updated_at = now();
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION apply_recipient_status_deltas() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  WITH d AS (
    SELECT o.campaign_id, o.status AS old_status, n.status AS new_status, n.contact_id, n.campaign_id AS cid,
           n.sent_at, n.delivered_at, n.read_at, n.failed_at
    FROM o JOIN n ON n.id = o.id
    WHERE o.status IS DISTINCT FROM n.status
  ),
  agg AS (
    SELECT campaign_id,
      count(*) FILTER (WHERE new_status='queued')    - count(*) FILTER (WHERE old_status='queued')    AS d_queued,
      count(*) FILTER (WHERE new_status='sending')   - count(*) FILTER (WHERE old_status='sending')   AS d_sending,
      count(*) FILTER (WHERE new_status='sent')      - count(*) FILTER (WHERE old_status='sent')      AS d_sent,
      count(*) FILTER (WHERE new_status='delivered') - count(*) FILTER (WHERE old_status='delivered') AS d_delivered,
      count(*) FILTER (WHERE new_status='read')      - count(*) FILTER (WHERE old_status='read')      AS d_read,
      count(*) FILTER (WHERE new_status='failed')    - count(*) FILTER (WHERE old_status='failed')    AS d_failed,
      count(*) FILTER (WHERE new_status='skipped')   - count(*) FILTER (WHERE old_status='skipped')   AS d_skipped,
      count(*) FILTER (WHERE new_status='cancelled') - count(*) FILTER (WHERE old_status='cancelled') AS d_cancelled,
      min(sent_at) FILTER (WHERE new_status='sent') AS first_sent
    FROM d GROUP BY campaign_id
  )
  INSERT INTO campaign_stats (campaign_id, queued, sending, sent, delivered, read, failed, skipped, cancelled, first_sent_at, last_event_at)
  SELECT campaign_id, d_queued, d_sending, d_sent, d_delivered, d_read, d_failed, d_skipped, d_cancelled, first_sent, now() FROM agg
  ON CONFLICT (campaign_id) DO UPDATE SET
    queued = campaign_stats.queued + EXCLUDED.queued,
    sending = campaign_stats.sending + EXCLUDED.sending,
    sent = campaign_stats.sent + EXCLUDED.sent,
    delivered = campaign_stats.delivered + EXCLUDED.delivered,
    read = campaign_stats.read + EXCLUDED.read,
    failed = campaign_stats.failed + EXCLUDED.failed,
    skipped = campaign_stats.skipped + EXCLUDED.skipped,
    cancelled = campaign_stats.cancelled + EXCLUDED.cancelled,
    first_sent_at = coalesce(campaign_stats.first_sent_at, EXCLUDED.first_sent_at),
    last_event_at = now(),
    updated_at = now();

  -- per-contact counters: count transitions INTO sent/delivered/read/failed
  INSERT INTO contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at, last_campaign_id)
  SELECT n.contact_id,
    count(*) FILTER (WHERE n.status='sent' AND o.status <> 'sent'),
    count(*) FILTER (WHERE n.status='delivered' AND o.status <> 'delivered'),
    count(*) FILTER (WHERE n.status='read' AND o.status <> 'read'),
    count(*) FILTER (WHERE n.status='failed' AND o.status <> 'failed'),
    max(n.sent_at) FILTER (WHERE n.status='sent'),
    max(n.delivered_at) FILTER (WHERE n.status='delivered'),
    max(n.read_at) FILTER (WHERE n.status='read'),
    max(n.failed_at) FILTER (WHERE n.status='failed'),
    (array_agg(n.campaign_id))[1]
  FROM n JOIN o ON o.id = n.id
  WHERE n.contact_id IS NOT NULL AND o.status IS DISTINCT FROM n.status
    AND n.status IN ('sent','delivered','read','failed')
  GROUP BY n.contact_id
  ON CONFLICT (contact_id) DO UPDATE SET
    sent = contact_message_stats.sent + EXCLUDED.sent,
    delivered = contact_message_stats.delivered + EXCLUDED.delivered,
    read = contact_message_stats.read + EXCLUDED.read,
    failed = contact_message_stats.failed + EXCLUDED.failed,
    last_sent_at = greatest(contact_message_stats.last_sent_at, EXCLUDED.last_sent_at),
    last_delivered_at = greatest(contact_message_stats.last_delivered_at, EXCLUDED.last_delivered_at),
    last_read_at = greatest(contact_message_stats.last_read_at, EXCLUDED.last_read_at),
    last_failed_at = greatest(contact_message_stats.last_failed_at, EXCLUDED.last_failed_at),
    last_campaign_id = EXCLUDED.last_campaign_id;
  RETURN NULL;
END $$;

CREATE TRIGGER trg_recipients_insert AFTER INSERT ON campaign_recipients
  REFERENCING NEW TABLE AS n FOR EACH STATEMENT EXECUTE FUNCTION apply_recipient_inserts();
CREATE TRIGGER trg_recipients_status AFTER UPDATE ON campaign_recipients
  REFERENCING OLD TABLE AS o NEW TABLE AS n FOR EACH STATEMENT EXECUTE FUNCTION apply_recipient_status_deltas();

-- Autovacuum tuning for the big table so planner estimates stay fresh after bulk jobs.
ALTER TABLE contacts SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_analyze_scale_factor = 0.005);
