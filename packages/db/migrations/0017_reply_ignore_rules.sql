-- Auto-replies ("Thank you for your message…"), reactions and stray media drown out the replies
-- that mean something. A rule marks them as noise for reporting; nothing is deleted, and a rule
-- never affects opt-out handling — a contact who asks to stop is always suppressed.
CREATE TABLE "reply_ignore_rules" (
  "id" uuid PRIMARY KEY,
  "pattern" text,
  "match" text NOT NULL DEFAULT 'exact',
  "type" text,
  "note" text,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "reply_ignore_match_ck" CHECK ("match" IN ('exact', 'contains', 'starts_with')),
  CONSTRAINT "reply_ignore_target_ck" CHECK ("pattern" IS NOT NULL OR "type" IS NOT NULL)
);

ALTER TABLE "inbound_messages" ADD COLUMN "is_ignored" boolean NOT NULL DEFAULT false;
ALTER TABLE "inbound_messages" ADD COLUMN "ignored_rule_id" uuid REFERENCES "reply_ignore_rules"("id") ON DELETE SET NULL;
CREATE INDEX "inbound_ignored_ix" ON "inbound_messages" ("received_at" DESC) WHERE "is_ignored";

-- One definition of "this rule matches this reply", shared by live intake and by re-applying a
-- rule to what already arrived. LIKE metacharacters in a pattern are escaped, not honoured.
CREATE OR REPLACE FUNCTION reply_matches_rule(body text, msg_type text, pattern text, match_kind text, rule_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT (rule_type IS NULL OR msg_type = rule_type)
     AND (
       pattern IS NULL
       OR (body IS NOT NULL AND CASE match_kind
             WHEN 'exact' THEN lower(body) = lower(pattern)
             WHEN 'contains' THEN body ILIKE '%' || replace(replace(replace(pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%'
             WHEN 'starts_with' THEN body ILIKE replace(replace(replace(pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%'
             ELSE false END)
     );
$$;
