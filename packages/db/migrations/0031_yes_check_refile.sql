-- Presses filed under the wrong webinar before 4 Oct 2026 (the old check used the 10:30 transition and the
-- Future Webinar tab; 172 presses landed under 06 Oct). the owner's rule: a WhatsApp press belongs to the webinar
-- whose start + 45 minutes comes next. A wrong row moves to that tag; if the person is already there, it is
-- marked misfiled (kept, never counted or sent). Rows already sent are left alone.
with parsed as (
  select id, phone_e164, checked_at,
    to_timestamp(substring(webinar_tag from '^(\d{2}[A-Za-z]+\d{4}-\d{2}:\d{2})'), 'DDFMMonthYYYY-HH24:MI')::timestamp as start_local,
    regexp_replace(webinar_tag, '^\d{2}[A-Za-z]+\d{4}', '') as suffix,
    (pressed_at at time zone 'Asia/Kolkata') as p_local
  from webinar_yes_checks
  where webinar_tag ~ '^\d{2}[A-Za-z]+\d{4}-\d{2}:\d{2}-' and status in ('missing', 'in_sheet') and sent_at is null
), wrong as (
  select *, (p_local - extract(epoch from start_local::time) * interval '1 second' - interval '45 minutes')::date + 1 as right_date
  from parsed
  where p_local < start_local - interval '1 day' + interval '45 minutes' or p_local >= start_local + interval '45 minutes'
), target as (
  select *, to_char(right_date, 'DD') || to_char(right_date, 'FMMonth') || to_char(right_date, 'YYYY') || suffix as right_tag from wrong
), pick as (
  select distinct on (phone_e164, right_tag) id, right_tag from target t
  where not exists (select 1 from webinar_yes_checks o where o.webinar_tag = t.right_tag and o.phone_e164 = t.phone_e164)
  order by phone_e164, right_tag, checked_at
)
update webinar_yes_checks w set webinar_tag = pick.right_tag from pick where w.id = pick.id;

update webinar_yes_checks w set status = 'misfiled'
from (
  select id, to_timestamp(substring(webinar_tag from '^(\d{2}[A-Za-z]+\d{4}-\d{2}:\d{2})'), 'DDFMMonthYYYY-HH24:MI')::timestamp as start_local,
    (pressed_at at time zone 'Asia/Kolkata') as p_local
  from webinar_yes_checks
  where webinar_tag ~ '^\d{2}[A-Za-z]+\d{4}-\d{2}:\d{2}-' and status in ('missing', 'in_sheet') and sent_at is null
) p
where w.id = p.id and (p.p_local < p.start_local - interval '1 day' + interval '45 minutes' or p.p_local >= p.start_local + interval '45 minutes');
