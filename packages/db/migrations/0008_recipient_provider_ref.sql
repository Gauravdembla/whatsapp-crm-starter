-- wa.team returns its own `queue_id` alongside the Meta wamid, and their support asks for that id
-- when a message has to be traced. Meta Cloud issues no equivalent, so the column stays nullable.

ALTER TABLE "campaign_recipients" ADD COLUMN IF NOT EXISTS "provider_ref" text;
