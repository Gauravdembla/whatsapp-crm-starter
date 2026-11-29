-- Sending numbers with their BM (WABA Details sheet) and live quality, status and BM limit from Meta (6 Oct 2026).
create table if not exists waba_numbers (
  number text primary key,
  bm text,
  channel_name text,
  platform text not null,
  waba_id text,
  phone_number_id text,
  sheet_quality text,
  sheet_limit text,
  sheet_status text,
  live_quality text,
  live_status text,
  live_bm_limit text,
  name_status text,
  live_checked_at timestamptz,
  live_error text,
  excluded_reason text,
  seen_at timestamptz not null default now()
);
create index if not exists waba_numbers_bm_ix on waba_numbers (bm);
