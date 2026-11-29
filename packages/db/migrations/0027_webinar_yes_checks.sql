-- People who pressed a "yes, I'll attend" button, checked against the scheduler sheet's Master Leads
-- Data under the webinar's tag; missing ones are later sent to the registration webhook (the owner, 4 Oct 2026).
create table if not exists webinar_yes_checks (
  id uuid primary key,
  webinar_tag text not null,
  phone_e164 text not null,
  contact_id uuid references contacts(id) on delete set null,
  button text not null,
  pressed_at timestamptz not null,
  status text not null,
  first_missing_at timestamptz,
  checked_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  response_status integer
);
create unique index if not exists wyc_tag_phone_uq on webinar_yes_checks (webinar_tag, phone_e164);
create index if not exists wyc_status_ix on webinar_yes_checks (webinar_tag, status);
