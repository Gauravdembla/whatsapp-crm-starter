-- 20 Oct 2026: Meta's "Your WhatsApp Business account is violating policy" emails put the named number, and every number
-- sharing its WABA, into the do-not-use zone. One row per notice; numbers_marked is what was blocked for it.
create table if not exists waba_policy_notices (
  id uuid primary key,
  message_id text,
  received_at timestamptz not null,
  source text not null,
  subject text,
  kind text not null,
  account_name text not null,
  number text,
  meta_waba_id text,
  registry_waba_id text,
  numbers_marked text[] not null default '{}',
  excerpt text,
  cleared_at timestamptz,
  cleared_by uuid references users(id),
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists waba_policy_notices_msg_uq on waba_policy_notices (message_id, account_name, kind) where message_id is not null;
create index if not exists waba_policy_notices_active_ix on waba_policy_notices (received_at desc) where cleared_at is null;
