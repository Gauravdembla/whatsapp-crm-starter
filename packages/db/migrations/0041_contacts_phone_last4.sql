-- 25 Oct 2026: a GPay screenshot shows only the payer's last four digits; find them through an index, not a scan of 2M contacts.
create index if not exists contacts_phone_last4_ix on contacts (right(phone_e164, 4)) where phone_e164 is not null and deleted_at is null;
