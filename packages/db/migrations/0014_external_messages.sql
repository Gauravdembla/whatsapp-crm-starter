-- Messages sent outside this CRM (the wa.team panel, the old sender) arrive as Meta status
-- callbacks whose wamid matches no campaign_recipients row. One row per such message, keyed by
-- wamid, resolved to a contact by the recipient phone, with the same monotonic status rule.
CREATE TABLE "external_messages" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "wamid" text NOT NULL UNIQUE,
  "contact_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL,
  "phone_e164" text NOT NULL,
  "connection_id" uuid REFERENCES "whatsapp_connections"("id") ON DELETE SET NULL,
  "phone_number_id" text,
  "waba_id" text,
  "template_name" text,
  "campaign_label" text,
  "status" "recipient_status" NOT NULL,
  "sent_at" timestamptz,
  "delivered_at" timestamptz,
  "read_at" timestamptz,
  "failed_at" timestamptz,
  "error_code" integer,
  "error_title" text,
  "error_detail" text,
  "last_event_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX "external_messages_contact_ix" ON "external_messages" ("contact_id", "last_event_at" DESC);
CREATE INDEX "external_messages_phone_ix" ON "external_messages" ("phone_e164", "last_event_at" DESC);
-- Unresolved rows are swept by a later job once the contact exists.
CREATE INDEX "external_messages_unresolved_ix" ON "external_messages" ("phone_e164") WHERE "contact_id" IS NULL;

-- Same per-contact counters the campaign_recipients triggers maintain, so the engagement numbers
-- on a contact mean the same thing whoever sent the message.
CREATE OR REPLACE FUNCTION apply_external_message_inserts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at)
  SELECT n.contact_id,
    count(*) FILTER (WHERE n.status = 'sent'),
    count(*) FILTER (WHERE n.status = 'delivered'),
    count(*) FILTER (WHERE n.status = 'read'),
    count(*) FILTER (WHERE n.status = 'failed'),
    max(n.sent_at) FILTER (WHERE n.status = 'sent'),
    max(n.delivered_at) FILTER (WHERE n.status = 'delivered'),
    max(n.read_at) FILTER (WHERE n.status = 'read'),
    max(n.failed_at) FILTER (WHERE n.status = 'failed')
  FROM n
  WHERE n.contact_id IS NOT NULL AND n.status IN ('sent', 'delivered', 'read', 'failed')
  GROUP BY n.contact_id
  ON CONFLICT (contact_id) DO UPDATE SET
    sent = contact_message_stats.sent + EXCLUDED.sent,
    delivered = contact_message_stats.delivered + EXCLUDED.delivered,
    read = contact_message_stats.read + EXCLUDED.read,
    failed = contact_message_stats.failed + EXCLUDED.failed,
    last_sent_at = greatest(contact_message_stats.last_sent_at, EXCLUDED.last_sent_at),
    last_delivered_at = greatest(contact_message_stats.last_delivered_at, EXCLUDED.last_delivered_at),
    last_read_at = greatest(contact_message_stats.last_read_at, EXCLUDED.last_read_at),
    last_failed_at = greatest(contact_message_stats.last_failed_at, EXCLUDED.last_failed_at);
  RETURN NULL;
END $$;

-- An update only counts a transition INTO a status, so a replayed callback adds nothing.
CREATE OR REPLACE FUNCTION apply_external_message_updates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at)
  SELECT n.contact_id,
    count(*) FILTER (WHERE n.status = 'sent'),
    count(*) FILTER (WHERE n.status = 'delivered'),
    count(*) FILTER (WHERE n.status = 'read'),
    count(*) FILTER (WHERE n.status = 'failed'),
    max(n.sent_at) FILTER (WHERE n.status = 'sent'),
    max(n.delivered_at) FILTER (WHERE n.status = 'delivered'),
    max(n.read_at) FILTER (WHERE n.status = 'read'),
    max(n.failed_at) FILTER (WHERE n.status = 'failed')
  FROM n JOIN o ON o.id = n.id
  WHERE n.contact_id IS NOT NULL AND n.status IN ('sent', 'delivered', 'read', 'failed')
    AND o.status IS DISTINCT FROM n.status
  GROUP BY n.contact_id
  ON CONFLICT (contact_id) DO UPDATE SET
    sent = contact_message_stats.sent + EXCLUDED.sent,
    delivered = contact_message_stats.delivered + EXCLUDED.delivered,
    read = contact_message_stats.read + EXCLUDED.read,
    failed = contact_message_stats.failed + EXCLUDED.failed,
    last_sent_at = greatest(contact_message_stats.last_sent_at, EXCLUDED.last_sent_at),
    last_delivered_at = greatest(contact_message_stats.last_delivered_at, EXCLUDED.last_delivered_at),
    last_read_at = greatest(contact_message_stats.last_read_at, EXCLUDED.last_read_at),
    last_failed_at = greatest(contact_message_stats.last_failed_at, EXCLUDED.last_failed_at);
  RETURN NULL;
END $$;

CREATE TRIGGER trg_external_messages_insert AFTER INSERT ON "external_messages"
  REFERENCING NEW TABLE AS n FOR EACH STATEMENT EXECUTE FUNCTION apply_external_message_inserts();
CREATE TRIGGER trg_external_messages_update AFTER UPDATE ON "external_messages"
  REFERENCING OLD TABLE AS o NEW TABLE AS n FOR EACH STATEMENT EXECUTE FUNCTION apply_external_message_updates();
