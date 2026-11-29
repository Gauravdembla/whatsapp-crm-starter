-- Filtering contacts by what they replied drives from this table, so the button label needs its
-- own index; the table holds replies only, not the far larger status stream.
CREATE INDEX "inbound_text_ix" ON "inbound_messages" (lower("text_body"), "contact_id")
  WHERE "text_body" IS NOT NULL AND "contact_id" IS NOT NULL;
