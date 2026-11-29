-- Run planner: suggested data sets and WABA numbers per webinar, and the owner's standing feedback (4 Oct 2026).
create table if not exists planner_plans (
  id uuid primary key,
  target_date date not null,
  sheet_tab text not null,
  status text not null default 'building',
  settings jsonb not null,
  data_rows jsonb not null default '[]'::jsonb,
  waba_rows jsonb not null default '[]'::jsonb,
  facts jsonb not null default '{}'::jsonb,
  error text,
  job_id uuid,
  run_id uuid references batch_runs(id) on delete set null,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  used_at timestamptz
);
create index if not exists planner_plans_created_ix on planner_plans (created_at desc);

create table if not exists planner_rules (
  id uuid primary key,
  kind text not null,
  target text not null,
  action text not null,
  value integer,
  note text,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create unique index if not exists planner_rules_uq on planner_rules (kind, target, action);
