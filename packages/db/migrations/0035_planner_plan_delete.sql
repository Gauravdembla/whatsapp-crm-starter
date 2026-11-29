-- the owner (7 Oct 2026): old plans can be deleted from Plan a run. The row is kept with deleted_at so the run it
-- made and the audit trail stay intact; nothing else reads plans.
alter table planner_plans add column if not exists deleted_at timestamptz;
