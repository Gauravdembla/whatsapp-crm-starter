-- Scope sender uniqueness to the provider.
--
-- `phone_number_id` is issued inside a provider's own namespace: wa.team mints its own ids and Meta
-- mints Meta's, so two rows sharing a value are not necessarily the same sender. The legacy system
-- keeps wa.team senders in `whatsappv2s` and Meta Cloud senders in `whatsappclouds`, and the same
-- number can appear in both while a provider switch is in progress. A unique index on the id alone
-- rejected the second one during migration.

DROP INDEX IF EXISTS "wa_conn_phone_uq";

CREATE UNIQUE INDEX "wa_conn_phone_uq"
  ON "whatsapp_connections" USING btree ("phone_number_id", "provider")
  WHERE "whatsapp_connections"."deleted_at" is null;
