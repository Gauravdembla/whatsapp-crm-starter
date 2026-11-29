# WhatsApp Campaign CRM — working conventions

Read `docs/DESIGN.md` for the product/design context. This file is the contract for code in this repo.

## Stack
Node 22, TypeScript (strict, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`), pnpm workspaces, Fastify 5 + `fastify-type-provider-zod` (zod 4), Drizzle ORM 0.45 (`casing: 'snake_case'`), PostgreSQL 16, pg-boss 12, Vitest 5. No Docker locally: tests use a local Postgres (`TEST_DATABASE_URL`).

## Layout
- `packages/db` — Drizzle schema (`src/schema/*.ts`), SQL migrations (`migrations/NNNN_name.sql`, applied by `src/migrate.ts` in filename order), seed.
- `packages/shared` — enums/constants shared by api, web, tools.
- `packages/normaliser` — phone (`normalisePhone`, `toE164`, `toLegacyDigits`), email (`normaliseEmail`), `slugKey`. **Always** normalise phones/emails through this package.
- `apps/api` — Fastify API (`src/server.ts`) and worker (`src/worker.ts`). Modules live in `src/modules/<name>/{routes.ts,service.ts,schemas.ts}`; jobs in `src/jobs/<name>.ts` (call `registerJob` and import the file in `src/jobs/index.ts`).
- `apps/web` — Next.js dashboard.

## API conventions
- Route plugins are typed `const xRoutes: FastifyPluginAsyncZod = async (app) => { ... }; export default xRoutes;` and registered in `src/modules/index.ts` (mounted under `/v1`).
- Every route has `schema: { tags, params/querystring/body, response: { <status>: zodSchema } }`. Response schemas are the source of the OpenAPI doc. Dates are `z.date()` (serialised as ISO).
- Auth: `preHandler: app.requireUser(['admin','manager'])` for user-only routes; `app.requireScope('contacts:write', ['admin','manager'])` for routes that API keys may also call. `req.auth` is `{kind:'user'|'api_key', ...}`.
- Errors: throw `AppError`/helpers from `src/lib/errors.ts` (`notFound`, `badRequest`, `conflict(code,msg)`, `forbidden`). Responses are RFC 7807 problem+json.
- Lists: keyset pagination via `src/lib/pagination.ts` (`pageQuery`, `paged(dto)`) + `src/lib/cursor.ts`. Never offset/limit for contacts.
- Mutations write an audit row via `audit(db, req, {action, entityType, entityId, changes})` (`src/lib/audit.ts`).
- Long work → tracked job: `enqueueTrackedJob(app, QUEUES.x, params, {createdBy})` (`src/lib/jobs.ts`), worker reports with `jobStarted/jobProgress/jobDone/jobFailed`.
- IDs: `newId()` (uuid v7) from `src/lib/ids.ts`. Secrets at rest: `app.cipher.encrypt/decrypt` (AES-256-GCM, bytea columns). Never return secrets in responses; never log them.
- Services take `app` (for db/boss/cipher/config/log) and return plain functions; routes stay thin.
- Domain events: anything an outbound webhook may care about goes through the outbox — `emitEvent(app, db|tx, { type, aggregateType, aggregateId, payload, actor: req.auth })` (`src/lib/events.ts`). `type` must be one of `WEBHOOK_EVENTS` (`@aoe/shared`); `payload` is the JSON consumers receive as `data`. Pass the transaction when you have one: the `domain_events` row and the `events.fanout` job are then committed atomically (pg-boss `db` option via `txDatabase`). Fan-out to `webhook_subscriptions` and signed delivery (`X-AOE-Signature: v1=hmac_sha256(secret, ts + '.' + body)`, retries 1m/5m/30m/2h/12h, then `dead`; 20 consecutive failures disable the subscription) live in `src/jobs/events.ts`. Emit after the state change, never from reads.
- Plain (untracked) jobs: `sendJob(app, QUEUES.x, data, { startAfter, singletonKey, queueOptions })` (`src/lib/queue.ts`) creates the queue on first use. pg-boss only dedupes `singletonKey` under `short`/`stately`/`exclusive` queue policies — pass `queueOptions: { policy }` and set the same `options.policy` in `registerJob`.
- Outbound HTTP (webhooks, Google APIs) goes through `getFetch()` from `src/lib/http.ts` so tests can stub it with `setFetch()`; never call `fetch` directly.

## Database
- Schema changes: edit `packages/db/src/schema/*.ts` AND add a new `packages/db/migrations/NNNN_<topic>.sql` (hand-written SQL; `pnpm --filter @aoe/db generate` can help draft it — do not commit the `drizzle/` folder). Run `pnpm db:migrate`.
- Big-table rules (`contacts` is 2M+ rows): every query must hit an index; prefer partial indexes; use `EXPLAIN` in tests for hot paths; bulk work in chunks of ≤5k inside jobs; counts are estimates unless asked.

## Testing
- `pnpm --filter @aoe/api test` (Vitest, `test/**/*.test.ts`, sequential files). `test/helpers.ts` gives `makeApp()` (app + pool) and `truncateAll(pool)`; `globalSetup` re-creates the schema from migrations.
- To run tests in an isolated database: `createdb <name>` then `TEST_DATABASE_URL=postgres://localhost:5432/<name> pnpm --filter @aoe/api test`.
- Every module ships route-level tests (`app.inject`) covering auth/roles and the main flows.

## Style
- Small files, named exports, no default exports except route plugins and Fastify plugins. No `any`. No comments that restate the code. Keep functions under ~60 lines.
- Run `pnpm -r typecheck` and the package tests before finishing a task.
