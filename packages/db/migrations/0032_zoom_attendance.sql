-- Zoom attendance, read from the "Zoom Fetch ( 2026 Webinar Data Sheet )" one tab per webinar (5 Oct 2026).
create table if not exists zoom_webinars (
  id uuid primary key,
  sheet_gid integer not null,
  tab_title text not null,
  zoom_id text not null,
  webinar_date date not null,
  topic text,
  duration_minutes integer,
  registrants integer,
  presents integer,
  absentees integer,
  rows integer not null default 0,
  tab_row_count integer not null default 0,
  status text not null,
  error text,
  synced_at timestamptz not null default now()
);
create unique index if not exists zoom_webinars_gid_uq on zoom_webinars (sheet_gid);
create index if not exists zoom_webinars_date_ix on zoom_webinars (webinar_date desc);

create table if not exists zoom_attendance (
  id uuid primary key,
  webinar_id uuid not null references zoom_webinars(id) on delete cascade,
  row_number integer not null,
  name text,
  email text,
  phone_raw text,
  phone_e164 text,
  contact_id uuid references contacts(id) on delete set null,
  approval text,
  present integer not null default 0,
  minutes integer,
  time_percent integer,
  category text,
  lead_source text,
  registration_status text,
  webinar_tag text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text
);
create unique index if not exists zoom_attendance_row_uq on zoom_attendance (webinar_id, row_number);
create index if not exists zoom_attendance_contact_ix on zoom_attendance (contact_id) where contact_id is not null;
create index if not exists zoom_attendance_phone_ix on zoom_attendance (phone_e164) where phone_e164 is not null;
