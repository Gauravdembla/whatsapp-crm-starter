-- Per sending number per day (Sender log), now that every wa.team message carries its sender (3 Oct 2026).
create index if not exists external_messages_connection_sent_ix on external_messages (connection_id, sent_at) where connection_id is not null;
