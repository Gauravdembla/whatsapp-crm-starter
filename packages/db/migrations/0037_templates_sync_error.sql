-- 8 Oct 2026: 73 wa.team channels answered 401 to every template sync (every 6 h, 3 error logs each with the retries).
-- The failure is kept on the connection and shown there; the sync leaves such a connection out for a week.
alter table whatsapp_connections add column if not exists templates_sync_error text;
alter table whatsapp_connections add column if not exists templates_sync_failed_at timestamptz;
