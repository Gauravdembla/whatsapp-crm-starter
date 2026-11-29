-- A typed reply without "stop" is read by AI to decide whether the sender wants no more messages.
-- opt_out_check: pending | unsubscribe | keep | unsure (null: not checked, e.g. a button tap or a stop).
alter table inbound_messages add column if not exists opt_out_check text;
alter table inbound_messages add column if not exists opt_out_reason text;
create index if not exists inbound_optout_review_ix on inbound_messages (received_at desc)
  where opt_out_check in ('unsure', 'pending');
