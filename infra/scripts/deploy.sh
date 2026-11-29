#!/usr/bin/env bash
# Deploys the committed tree (HEAD) to the VPS: refuses while a pg-boss job is active, copies only
# what git tracks, rebuilds the given services, then trims Docker's build cache so a run of deploys
# cannot fill the shared disk again.
#
#   infra/scripts/deploy.sh              # api worker web
#   infra/scripts/deploy.sh web          # only the dashboard
#
# Needs: ssh key ~/.ssh/crm_deploy, and a clean idea of what HEAD contains (`git log -1`).
set -euo pipefail

HOST="${AOE_HOST:-root@your-server-ip}"
KEY="${AOE_SSH_KEY:-$HOME/.ssh/crm_deploy}"
REMOTE=/opt/aoe-crm
SERVICES="${*:-api worker web}"
# Build cache allowed after each deploy. The cache is one shared BuildKit store for every app on the box
# so the cap is sized for all of them, not just this repo.
# Docker 29: --max-used-space is the cap, --reserved-space only a floor, and --keep-storage no longer
# exists. No age filter: a day-old cache is "used recently" and an until= filter would spare exactly
# the layers a rebuild leaves behind.
CAP="${AOE_BUILD_CACHE:-60GB}"
COMPOSE='cd /opt/aoe-crm/infra && docker compose -f docker-compose.yml -f docker-compose.host-caddy.yml --env-file .env'
# Keepalives: on 8 Oct 2026 the build's connection dropped and the script hung for 10 minutes after the images were done.
ssh_() { ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -i "$KEY" "$HOST" "$@"; }

echo "== HEAD: $(git log --oneline -1)"
active_jobs() { ssh_ "$COMPOSE exec -T postgres sh -c 'psql -U \${POSTGRES_USER:-aoe} -d \${POSTGRES_DB:-aoe_crm} -At -c \"select name from pgboss.job where state = '\\''active'\\''\"'"; }
active=$(active_jobs)
if [ -n "$active" ]; then echo "ABORT: a job is active on the server: $active"; exit 1; fi

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
# The two Dockerfiles and the compose file travel too; infra/.env and the Caddy config stay the server's.
git archive HEAD apps packages pnpm-lock.yaml infra/api.Dockerfile infra/web.Dockerfile infra/docker-compose.yml | tar -x -C "$stage"
echo "== files that change on the server:"
rsync -a --itemize-changes --checksum -e "ssh -i $KEY" --exclude node_modules --exclude dist --exclude .next --exclude '.env*' \
  "$stage/apps" "$stage/packages" "$stage/pnpm-lock.yaml" "$stage/infra" "$HOST:$REMOTE/" | grep '^<' | awk '{print "   " $2}' || true

echo "== building: $SERVICES"
ssh_ "$COMPOSE build $SERVICES 2>&1 | grep -iE 'error|fail' | head -5" || true
# A job can start while the images build (7 Oct 2026: a plan began during a build and the restart killed it),
# so the containers are only swapped once nothing is active, waiting up to 15 minutes.
for i in $(seq 1 90); do
  active=$(active_jobs)
  [ -z "$active" ] && break
  [ "$i" = 1 ] && echo "== waiting for running jobs before restarting: $active"
  sleep 10
done
if [ -n "$active" ]; then echo "ABORT: still active after 15 minutes, nothing restarted (new images are built): $active"; exit 1; fi
ssh_ "$COMPOSE up -d --no-build $SERVICES 2>&1 | grep -iE 'error|fail' | head -5; sleep 20; $COMPOSE ps --format '{{.Service}} {{.Status}}'"
echo "== errors in the last 2 minutes (api, worker):"
ssh_ "$COMPOSE logs --since 2m api worker 2>&1 | grep -ciE '\"level\":(50|60)'" || true

if [ "${AOE_SKIP_PRUNE:-0}" = "1" ]; then echo "== prune skipped (AOE_SKIP_PRUNE=1)"; exit 0; fi
echo "== trimming Docker build cache to $CAP"
ssh_ "docker builder prune -af --max-used-space $CAP --reserved-space 5GB 2>&1 | tail -1; docker image prune -f 2>&1 | tail -1; docker system df | grep -E 'Build Cache|Images'"
echo "== done $(date +%H:%M)"
