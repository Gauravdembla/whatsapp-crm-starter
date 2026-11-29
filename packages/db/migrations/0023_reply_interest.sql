-- Typed replies are also read for interest (interested | not_interested | question | other), so a
-- run can be made of the people who replied "yes, I want" in the last few days.
alter table inbound_messages add column if not exists interest text;
alter table inbound_messages add column if not exists interest_reason text;
create index if not exists inbound_interested_ix on inbound_messages (contact_id, received_at desc)
  where interest = 'interested' and contact_id is not null;
