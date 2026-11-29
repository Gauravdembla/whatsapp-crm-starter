-- People in a run who were never sent (7 Oct 2026: 48 batches of 6 Oct stopped when their numbers ran out of
-- balance) are released: their send record is removed and the member row is kept with released_at.
alter table batch_members add column if not exists released_at timestamptz;
create index if not exists batch_members_released_ix on batch_members (batch_id) where released_at is not null;
