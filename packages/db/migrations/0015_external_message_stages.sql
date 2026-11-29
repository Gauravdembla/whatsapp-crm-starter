-- The wa.team send API answers with a queue_id before any status callback; keeping it lets a
-- message be traced back to the send that made it.
ALTER TABLE "external_messages" ADD COLUMN "provider_ref" text;
CREATE INDEX "external_messages_provider_ref_ix" ON "external_messages" ("provider_ref") WHERE "provider_ref" IS NOT NULL;

-- A delivered message was necessarily sent, and a read one was necessarily delivered. Counting
-- transitions INTO one status got this wrong whenever the earlier callback never reached us:
-- a message first seen as `delivered` left `sent` at 0. Count reaching a stage instead, so every
-- stage at or below the current one is counted exactly once.
CREATE OR REPLACE FUNCTION apply_external_message_inserts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at)
  SELECT n.contact_id,
    count(*) FILTER (WHERE n.status IN ('sent', 'delivered', 'read')),
    count(*) FILTER (WHERE n.status IN ('delivered', 'read')),
    count(*) FILTER (WHERE n.status = 'read'),
    count(*) FILTER (WHERE n.status = 'failed'),
    max(n.sent_at), max(n.delivered_at), max(n.read_at), max(n.failed_at)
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

CREATE OR REPLACE FUNCTION apply_external_message_updates() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contact_message_stats (contact_id, sent, delivered, read, failed, last_sent_at, last_delivered_at, last_read_at, last_failed_at)
  SELECT n.contact_id,
    count(*) FILTER (WHERE n.status IN ('sent', 'delivered', 'read') AND o.status NOT IN ('sent', 'delivered', 'read')),
    count(*) FILTER (WHERE n.status IN ('delivered', 'read') AND o.status NOT IN ('delivered', 'read')),
    count(*) FILTER (WHERE n.status = 'read' AND o.status <> 'read'),
    count(*) FILTER (WHERE n.status = 'failed' AND o.status <> 'failed'),
    max(n.sent_at), max(n.delivered_at), max(n.read_at), max(n.failed_at)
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

-- Rebuild the counters for the rows already written under the old rule.
UPDATE contact_message_stats s SET sent = x.sent, delivered = x.delivered, read = x.read, failed = x.failed
FROM (
  SELECT contact_id,
    count(*) FILTER (WHERE status IN ('sent', 'delivered', 'read')) AS sent,
    count(*) FILTER (WHERE status IN ('delivered', 'read')) AS delivered,
    count(*) FILTER (WHERE status = 'read') AS read,
    count(*) FILTER (WHERE status = 'failed') AS failed
  FROM external_messages WHERE contact_id IS NOT NULL GROUP BY contact_id
) x
WHERE s.contact_id = x.contact_id
  AND NOT EXISTS (SELECT 1 FROM campaign_recipients r WHERE r.contact_id = s.contact_id);

-- A message first seen as delivered or read was provably sent by then; record that floor so the
-- timestamps agree with the counters.
UPDATE external_messages SET sent_at = coalesce(sent_at, delivered_at, read_at, last_event_at)
WHERE sent_at IS NULL AND status IN ('sent', 'delivered', 'read');
UPDATE external_messages SET delivered_at = coalesce(delivered_at, read_at, last_event_at)
WHERE delivered_at IS NULL AND status IN ('delivered', 'read');
