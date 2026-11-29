-- Sender rotation ("which number did we last use, and how heavily?") needs the most recent run per
-- connection. The existing `campaigns_conn_ix (connection_id, status)` cannot answer that without a
-- sort, so the per-connection LATERAL in GET /v1/connections/usage falls back to scanning every
-- campaign row for the sender. Ordering the index by `started_at desc` turns each lookup into a
-- single index fetch. Only campaigns that actually ran carry a `started_at`, so the index is partial.

CREATE INDEX "campaigns_conn_started_ix"
  ON "campaigns" USING btree ("connection_id", "started_at" DESC)
  WHERE "campaigns"."started_at" is not null;
