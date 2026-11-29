# Deploying WhatsApp Campaign CRM

## First deploy (Ubuntu 22.04+ VPS, 4 vCPU / 8 GB / 100 GB SSD)
1. Install Docker Engine + Compose plugin. Point DNS `A` records for `WEB_DOMAIN` and `API_DOMAIN` at the server.
2. `git clone <repo> /opt/aoe-crm && cd /opt/aoe-crm/infra && cp .env.example .env` — fill every value (`openssl rand -hex 32` for `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY`).
3. `docker compose up -d --build`. The `api` container runs migrations before listening; `worker` starts after `api` is healthy; Caddy obtains TLS certificates automatically.
4. Create the first admin: `docker compose exec api node_modules/.bin/tsx apps/api/scripts/create-admin.ts you@example.com 'strong-password' 'Your Name'`.
5. Open `https://WEB_DOMAIN`, sign in, add Meta apps + WhatsApp connections under Connections, paste the webhook URL (`https://API_DOMAIN/webhooks/meta/<slug>`) and verify token into the Meta app dashboard.

## Operations
- Logs: `docker compose logs -f api worker`. Health: `https://API_DOMAIN/readyz`.
- Backups: nightly `pg_dump` into the `backups` volume (14 daily / 8 weekly / 6 monthly). Copy off-site with a host cron, e.g. `rclone sync /var/lib/docker/volumes/aoe-crm_backups/_data remote:aoe-backups`.
- Restore drill: `docker compose exec -T postgres psql -U aoe -c 'create database restore_test'` then `zcat backup.sql.gz | docker compose exec -T postgres psql -U aoe restore_test`.
- Upgrade: `git pull && docker compose up -d --build` (migrations are idempotent and locked). From a developer machine use `infra/scripts/deploy.sh [services]`: it refuses while a pg-boss job is active, copies only committed files, rebuilds, and trims the build cache (`docker builder prune -af --max-used-space 20GB`, Docker 29; `--reserved-space` is only a floor and `--keep-storage` no longer exists) so repeated deploys cannot fill the shared disk. Inside the api/worker containers, tsx lives at `apps/api/node_modules/.bin/tsx` (production-only install).
- Scale sending: run a second worker with `WORKER_QUEUES=connection.pump,campaign.start,campaign.materialize,campaign.finalize` and keep the first for everything else.
