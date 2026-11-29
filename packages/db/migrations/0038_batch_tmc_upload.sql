-- 14 Oct 2026: a run's rows go to legacy.example.com campaign_data straight from the CRM (the owner: the sheet stays too).
alter table batches add column if not exists tmc_uploaded_at timestamptz;
alter table batches add column if not exists tmc_rows integer;
alter table batches add column if not exists tmc_skipped integer;
alter table batches add column if not exists tmc_error text;
