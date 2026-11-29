-- Which WABA number sent which batch, with its quality rating when it was used (the owner, 3 Oct 2026).
create table if not exists campaign_sender_log (
  id uuid primary key,
  source_id text not null,
  campaign_key text not null,
  batch_id text not null,
  campaign_name text,
  campaign_at timestamptz,
  campaign_date date not null,
  waba_number text not null,
  connection_id uuid references whatsapp_connections(id) on delete set null,
  template_name text,
  external_campaign_id text,
  campaign_status text,
  quality_rating text,
  crm_quality_rating text,
  quality_captured_at timestamptz,
  sheet_row integer,
  first_synced_at timestamptz not null default now(),
  last_synced_at timestamptz not null default now()
);
create unique index if not exists csl_campaign_key_uq on campaign_sender_log (campaign_key);
create index if not exists csl_date_ix on campaign_sender_log (campaign_date desc, campaign_at);
create index if not exists csl_connection_ix on campaign_sender_log (connection_id, campaign_at desc) where connection_id is not null;
