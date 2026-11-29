-- The WABA's messaging limit when the batch went out (WABA Using → Limit), and fast lookups from a
-- person's send (contact_campaign_usage.batch_label) to the number that sent that batch.
alter table campaign_sender_log add column if not exists messaging_limit text;
create index if not exists csl_batch_ix on campaign_sender_log (batch_id);
