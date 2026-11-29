-- Reserving walks the audience in "waiting longest" order, so the sort must come off an index
-- rather than a sort of a million rows. Partial: only contacts that can actually be messaged.
CREATE INDEX "contacts_rest_order_ix" ON "contacts" ("last_wa_export_at" ASC NULLS FIRST, "created_at" ASC)
  WHERE "deleted_at" IS NULL AND "suppressed_at" IS NULL AND "phone_e164" IS NOT NULL;
