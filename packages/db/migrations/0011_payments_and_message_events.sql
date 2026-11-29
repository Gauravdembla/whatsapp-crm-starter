-- Payments taken in external systems (Razorpay, TagMango, the website) are pushed in by API and
-- kept as an append-only trail per contact, plus the per-message webhook events (message.sent /
-- delivered / read / failed / replied) and the spool that keeps their delivery volume bounded.
--
-- PostgreSQL 12+ allows ALTER TYPE ... ADD VALUE inside a transaction block as long as the new
-- value is not *used* in the same transaction; nothing below writes one of these values.

ALTER TYPE "public"."activity_type" ADD VALUE IF NOT EXISTS 'payment' BEFORE 'custom';

ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'payment.recorded';
ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'message.sent';
ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'message.delivered';
ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'message.read';
ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'message.failed';
ALTER TYPE "public"."webhook_event" ADD VALUE IF NOT EXISTS 'message.replied';

CREATE TABLE "payments" (
  "id"               uuid PRIMARY KEY,
  "contact_id"       uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
  "external_id"      text,
  "provider"         text NOT NULL DEFAULT 'other',
  "amount"           numeric(14, 2) NOT NULL,
  "currency"         char(3) NOT NULL DEFAULT 'INR',
  "status"           text NOT NULL,
  "description"      text,
  "product"          text,
  "paid_at"          timestamptz NOT NULL,
  "metadata"         jsonb,
  "raw"              jsonb,
  "created_by_actor" "actor_type",
  "created_by_id"    uuid,
  "created_at"       timestamptz NOT NULL DEFAULT now(),
  "updated_at"       timestamptz NOT NULL DEFAULT now()
);

-- A provider replaying its webhook must update the same row (captured -> refunded), never append a
-- second one. Payments with no provider id (manual entry) are free to repeat.
CREATE UNIQUE INDEX "payments_provider_external_uq" ON "payments" ("provider", "external_id")
  WHERE "external_id" IS NOT NULL;
CREATE INDEX "payments_contact_ix"   ON "payments" ("contact_id", "paid_at" DESC);
CREATE INDEX "payments_paid_at_ix"   ON "payments" ("paid_at" DESC, "id" DESC);
CREATE INDEX "payments_provider_ix"  ON "payments" ("provider", "paid_at" DESC);
CREATE INDEX "payments_status_ix"    ON "payments" ("status", "paid_at" DESC);

CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Spool for per-message webhook events. A 50k-recipient campaign produces up to 200k of them, so
-- they are appended here (one narrow row, no payload) and drained by the `message_events.flush`
-- job, which enriches a whole chunk in two queries and writes ONE webhook_deliveries row per
-- (subscription, event type, batch of N). Rows are deleted as they flush; `message_events` keeps
-- the permanent per-status record.
CREATE TABLE "message_event_outbox" (
  "id"           bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "type"         "webhook_event" NOT NULL,
  "recipient_id" bigint,
  "inbound_id"   bigint,
  "wamid"        text NOT NULL,
  "status"       text NOT NULL,
  "occurred_at"  timestamptz NOT NULL,
  "error_code"   integer,
  "error_title"  text,
  "error_detail" text,
  "created_at"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "meo_drain_ix" ON "message_event_outbox" ("type", "id");
