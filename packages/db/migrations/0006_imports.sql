-- Imports: sniffed CSV delimiter and failure reason per import job; keyset list indexes for imports and exports.
ALTER TABLE "import_jobs" ADD COLUMN "delimiter" text DEFAULT ',' NOT NULL;
ALTER TABLE "import_jobs" ADD COLUMN "error" text;
CREATE INDEX "import_jobs_created_ix" ON "import_jobs" ("created_at" desc, "id" desc);
CREATE INDEX "exports_created_ix" ON "exports" ("created_at" desc, "id" desc);
