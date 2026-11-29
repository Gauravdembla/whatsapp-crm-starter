-- the owner (7 Oct 2026): a WABA number that got a spam strike rests for 3 months. A rule with an end date applies to
-- plans for webinars before that date and stops on it.
alter table planner_rules add column if not exists until date;
