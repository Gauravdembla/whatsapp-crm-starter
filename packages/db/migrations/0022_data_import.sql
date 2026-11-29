-- Data Import: leads from many Google Sheets, one tab at a time, with a row log per tab so the
-- next import reads only new rows, and a staging table so every row's outcome is visible before
-- contacts are written.

CREATE TABLE "sheet_import_sources" (
  "id" uuid PRIMARY KEY,
  "label" text NOT NULL,
  "spreadsheet_id" text NOT NULL UNIQUE,
  "url" text,
  "title" text,
  "notes" text,
  "saved_mapping" jsonb,
  "saved_options" jsonb,
  "saved_constants" jsonb,
  "tabs_cache" jsonb,
  "tabs_cached_at" timestamptz,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "last_used_at" timestamptz
);
CREATE INDEX "sheet_import_sources_label_ix" ON "sheet_import_sources" (lower("label"));

-- Sheet imports reuse import_jobs; the CSV on disk is a snapshot of the tab's new rows.
ALTER TABLE "import_jobs"
  ADD COLUMN "source_kind" text NOT NULL DEFAULT 'csv',
  ADD COLUMN "sheet_source_id" uuid REFERENCES "sheet_import_sources"("id") ON DELETE SET NULL,
  ADD COLUMN "sheet_tab" text,
  ADD COLUMN "header_row" integer,
  ADD COLUMN "from_row" integer,
  ADD COLUMN "to_row" integer,
  ADD COLUMN "constants" jsonb,
  ADD COLUMN "auto_apply" boolean NOT NULL DEFAULT false,
  ADD COLUMN "checked_at" timestamptz,
  ADD COLUMN "check_counts" jsonb;
CREATE INDEX "import_jobs_sheet_ix" ON "import_jobs" ("sheet_source_id", "sheet_tab", "created_at" DESC) WHERE "sheet_source_id" IS NOT NULL;

-- Where each tab's import got to: the next import starts at last_row + 1.
CREATE TABLE "sheet_import_tabs" (
  "source_id" uuid NOT NULL REFERENCES "sheet_import_sources"("id") ON DELETE CASCADE,
  "tab" text NOT NULL,
  "header_row" integer NOT NULL DEFAULT 1,
  "header" text[] NOT NULL,
  "last_row" integer NOT NULL DEFAULT 0,
  "last_import_job_id" uuid REFERENCES "import_jobs"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("source_id", "tab")
);

-- One row per checked import row, with what will happen to it. `row` is the normalised contact so
-- apply needs no second parse; `sheet_row` is the Google row number so staff can find it.
CREATE TABLE "import_staged_rows" (
  "import_job_id" uuid NOT NULL REFERENCES "import_jobs"("id") ON DELETE CASCADE,
  "row_number" integer NOT NULL,
  "sheet_row" integer,
  "raw" jsonb NOT NULL,
  "row" jsonb,
  "name" text,
  "phone_e164" text,
  "email" text,
  "outcome" text NOT NULL,
  "reason" text,
  "contact_id" uuid,
  PRIMARY KEY ("import_job_id", "row_number")
);
CREATE INDEX "import_staged_outcome_ix" ON "import_staged_rows" ("import_job_id", "outcome", "row_number");
