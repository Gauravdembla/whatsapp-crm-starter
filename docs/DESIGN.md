# WhatsApp Campaign CRM — design

## Context

A contact and WhatsApp-campaign CRM for a business that messages a very large lead list (built and tested for 2M+ contacts) and runs webinars. Single organisation, internal team, roles admin / manager / agent.

## Decisions
- Stack: Node 22 + TypeScript, Fastify, **Drizzle ORM**, PostgreSQL 16, Zod → OpenAPI, **pg-boss** job queue (no Redis), Next.js dashboard (Tailwind + shadcn/ui + TanStack Table/Query), Docker Compose + Caddy on a VPS.
- Providers: **Meta WhatsApp Cloud API** and **wa.team v2**.
- The CRM receives Meta webhooks directly.
- Clean versioned API (`/v1`); automation tools (n8n, Flowmattic, Google Apps Script) call it with API keys.
- No sales-pipeline features (the model keeps `owner_id` ready).

## Architecture summary

### Monorepo
```
WhatsApp Campaign CRM/
  apps/api        Fastify API (src/server.ts) + worker (src/worker.ts) — same image
  apps/web        Next.js 15 App Router dashboard
  packages/db     Drizzle schema + SQL migrations + seed
  packages/shared zod DTOs, enums, filter DSL types
  packages/normaliser  phone (libphonenumber, region IN) / email / name — single source of truth for API and imports
  infra/          docker-compose.yml, Caddyfile, backup
```

### Data model (Postgres)
- `contacts` (uuid v7 pk, `lifecycle` enum lead/customer/webinar_lead, `name`, `email` lowercased nullable, `phone_e164`, `phone_national`, `whatsapp_e164` only when different, promoted attribution columns `lead_source, primary_lead_source, utm_source/medium/campaign/content/term, clid_type, clid_value, agency, city`, `attributes jsonb` (GIN jsonb_ops) for the long-tail custom fields, `wa_export_count`, `last_wa_export_at`, `wa_batch_label`, `suppressed_at`, `owner_id` reserved, `search_text` generated, soft delete). Partial unique indexes on email/phone; `(lifecycle, created_at desc, id desc)` list index; partial "fresh" index; trigram GIN on search_text.
- `custom_field_definitions` (key, label, type, storage column|jsonb, show_in_table, is_sensitive), `tags` + `contact_tags`, `suppressions` (separate table keyed by phone/email + `contacts.suppressed_at` cache), `contact_campaign_usage` + `export_batches`, `notes`, `activities`, `courses` + `enrolments`, `personal_information`, `users` (argon2id; verify old bcrypt then re-hash), `sessions` (rotating refresh tokens), `password_reset_tokens`, `api_keys` (hashed, scoped), `webhook_subscriptions` + `domain_events` outbox + `webhook_deliveries`, `audit_log` (monthly partitions), `jobs`, `import_jobs` + `import_row_errors`, `migration_quarantine`.
- Messaging: `meta_apps`, `whatsapp_connections` (provider meta_cloud|wateam, AES-GCM encrypted token, rate/concurrency/daily limit, health), `message_templates` cache, `media_assets`, `campaigns` (template snapshot, params, audience batch|filter|all_fresh|contact_ids|parent_failed, schedule, status), `campaign_stats` (trigger-maintained), `campaign_recipients` (one row per recipient; unique wamid), `message_events` (unique wamid+status), `webhook_inbox`, `inbound_messages`, `contact_message_stats`, `batch_runs` / `batches` / `batch_members` (replaces Google-Sheet batches and campaigndatas), `exports`.
- Webinars: `webinars` (role current|future|past, IST labels, tag, transition_at, successor), `webinar_tag_rules`, `webinar_history`.

### Campaign engine (pg-boss)
`campaign.start` (singleton, startAfter) → `campaign.materialize` (10k chunks) → `connection.pump` (stately per connection; claims 300 queued recipients with FOR UPDATE SKIP LOCKED; token bucket rate_per_sec default 9, concurrency 6; Meta error-code handling: 429/130429 backoff, 190 → connection error + pause, 132001/132012 → pause campaign, 131048 → pause 1h, others → failed) → `campaign.finalize`. `campaign.reconcile` cron every minute reclaims stale `sending` rows and re-arms jobs after restart. Also: `templates.sync`, `connection.health`, `media.ensure`, `webhook.inbox.process`, `events.deliver`, `webinar.transition`, `batch.reserve`, `batch.export.sheet|csv`, `contacts.import`, `contacts.bulk_op`, `exports.report_csv`, `maintenance.nightly`. Resend-failed = child campaign. Live progress via SSE from `campaign_stats`.

### Inbound Meta webhook
`GET/POST /webhooks/meta/:appSlug` — verify token / HMAC-SHA256 on raw body, insert `webhook_inbox`, 200 fast, process in batches: statuses → `message_events` + monotonic recipient status + counters; inbound text STOP/unsubscribe → suppression; account errors → connection.

### API (v1) — see agent design for full tables; highlights
Auth (login/refresh/logout/me/reset), Users, Contacts (list keyset + estimate counts, `POST /contacts/query` filter DSL with and/or, typed ops, tags has_any/all/none, `cf.<key>` storage-transparent), bulk ops as jobs (tag/edit/delete/lifecycle/suppress; by ids or by filter), Imports (multipart → mapping → dry-run → apply, 100k+ rows), Exports (CSV, campaign-batch), Suppressions, Tags, Custom fields, Courses, Notes/Activities/Personal info, Campaign usage mark/reset, Connections, Templates, Campaigns (+ recipients, errors, export, SSE events, resend-failed, preview, test-send), Batch runs (create / allocate senders / create-campaigns-for-run), Webinars + tag rules + public current-webinar (API key), Webhook subscriptions + deliveries, API keys, Audit log, Settings (Google Sheets, Meta apps). RFC 7807 errors; `Idempotency-Key` on mutations; OpenAPI at `/v1/openapi.json` + `/docs`.

### Dashboard (Next.js) sidebar
Overview · Contacts (All/Leads/Customers/Webinar leads, Segments, Suppression, Imports) · Campaigns (Campaigns, Batches, Reports, Templates) · Connections · Webinars (Current & Future, Tag rules) · Automation (Webhooks, API keys, Event log) · Settings (Team, Custom fields, Integrations, Profile, Audit log).

### Deployment
Compose: postgres:16, api, worker, web, caddy (TLS), pgbackup (daily, 14d/8w/6m). Env names only in `.env.example`. Health `/healthz`, `/readyz`; pino logs; prom metrics.

## Implementation phases
0. Foundations: monorepo, db package + first migration, API skeleton (config, db, errors, OpenAPI, health), Testcontainers harness, compose dev stack.
1. Auth & users, roles, audit log.
2. Normaliser, custom-field registry, tags, courses.
3. Contacts core + filter compiler + search + suppressions + campaign-usage.
4. pg-boss + jobs API; bulk ops; imports; exports (CSV + campaign batch + Google Sheets).
5. Connections (Meta + wa.team) + template sync; campaigns engine; inbound webhooks; reports; batches & daily workflow.
6. Webinars; outbound webhooks; API keys.
7. Dashboard (all pages).
8. Perf pass at 2M contacts; runbook.

## Verification
- `pnpm test` (Vitest + Testcontainers Postgres) per module; filter-compiler SQL snapshot tests; normaliser edge cases.
- Seed 2M synthetic contacts → EXPLAIN ANALYZE list/query/search p95 < 300 ms.
- 1,000-recipient canary campaign on one sender; restart worker mid-run; ≤6 duplicates; stats match Meta.
- Browser walkthrough of every dashboard route.
