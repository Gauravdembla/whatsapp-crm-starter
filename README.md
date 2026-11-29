# WhatsApp Campaign CRM

Contact + WhatsApp campaign CRM built to hold 2M+ leads. Node 22 + TypeScript + Fastify + Drizzle + PostgreSQL 16 + pg-boss, Next.js dashboard.

See `docs/DESIGN.md` for the full design and phases.

## Layout
- `apps/api` — Fastify API and background worker (same package, two entrypoints)
- `apps/web` — Next.js admin dashboard
- `packages/db` — Drizzle schema, SQL migrations, seed
- `packages/shared` — zod DTOs and enums shared by API, web and tools
- `packages/normaliser` — phone / email normalisation (single source of truth)
- `infra` — Docker Compose, Caddy, backups

## Local development
```bash
cp .env.example .env   # fill JWT_SECRET and TOKEN_ENCRYPTION_KEY
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev:api
```
