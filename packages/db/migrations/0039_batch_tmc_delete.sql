-- 15 Oct 2026: tmc rows are replaced on re-upload and cleared after a few days; the batch keeps what tmc deleted and when.
alter table batches add column if not exists tmc_deleted integer;
alter table batches add column if not exists tmc_cleared_at timestamptz;
