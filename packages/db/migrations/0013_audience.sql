-- Audience definitions shared by batch runs and campaigns.

-- Campaigns can now carry a full audience definition in `audience_ref`.
ALTER TYPE "campaign_audience_type" ADD VALUE IF NOT EXISTS 'audience';

-- Batch runs reserve from an audience definition instead of the hardcoded fresh-lead query.
ALTER TABLE "batch_runs" ADD COLUMN IF NOT EXISTS "audience" jsonb;

-- Include by lead source matches either column, so both need an index.
CREATE INDEX IF NOT EXISTS "contacts_primary_lead_source_ix" ON "contacts" ("primary_lead_source")
  WHERE "primary_lead_source" is not null;

-- The recency advisory ("messaged in the last N days") and its exclusion.
CREATE INDEX IF NOT EXISTS "contacts_last_export_ix" ON "contacts" ("last_wa_export_at")
  WHERE "last_wa_export_at" is not null AND "deleted_at" is null;

-- "people who received campaign X" (include) and "not already in this campaign" (reservation anti-join).
CREATE INDEX IF NOT EXISTS "cr_campaign_contact_ix" ON "campaign_recipients" ("campaign_id", "contact_id")
  WHERE "contact_id" is not null;

-- Campaign usage rows written by all_fresh / audience reservations.
CREATE INDEX IF NOT EXISTS "ccu_campaign_ix" ON "contact_campaign_usage" ("campaign_id", "contact_id")
  WHERE "campaign_id" is not null;

-- Safety-rule breakdown ("how many did we remove and why"). These populations are tiny, so a
-- narrow partial index lets the preview count them without touching the 2M-row heap.
CREATE INDEX IF NOT EXISTS "contacts_suppressed_ix" ON "contacts" ("suppressed_at")
  WHERE "suppressed_at" is not null AND "deleted_at" is null;
CREATE INDEX IF NOT EXISTS "contacts_no_mobile_ix" ON "contacts" ("id")
  WHERE "phone_e164" is null AND "deleted_at" is null;
CREATE INDEX IF NOT EXISTS "contacts_deleted_ix" ON "contacts" ("deleted_at") WHERE "deleted_at" is not null;

-- Already registered for the webinar being promoted: attributes->>'webinar_tag'.
CREATE INDEX IF NOT EXISTS "contacts_webinar_tag_ix" ON "contacts" (("attributes" ->> 'webinar_tag'))
  WHERE "attributes" ? 'webinar_tag';
