-- The WABA number that received each "yes" press, sent to the registration webhook (4 Oct 2026).
alter table webinar_yes_checks add column if not exists connection_id uuid references whatsapp_connections(id) on delete set null;
update webinar_yes_checks w set connection_id = i.connection_id
from inbound_messages i
where w.connection_id is null and i.contact_id = w.contact_id and i.received_at = w.pressed_at and i.from_phone = w.phone_e164;
-- Failed sends wait 5, 10, 15, 20 minutes between attempts now that the check runs every minute.
alter table webinar_yes_checks add column if not exists last_attempt_at timestamptz;
