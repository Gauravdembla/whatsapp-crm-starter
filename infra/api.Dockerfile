# syntax=docker/dockerfile:1.7
# API + worker image. Runs TypeScript directly with tsx (no build step) — simple and fast enough at this scale.
#
# Kept small on purpose (28 Sep 2026: the old image was 2.98 GB and every deploy left ~110 GB of
# build cache on the shared VPS): production dependencies only, for the api and the packages it
# uses, and no `chown -R /app`, which rewrote the whole node_modules into a second 950 MB layer.
FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@12.4.2 --activate && apk add --no-cache wget \
  && mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --chown=node:node pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node packages/db/package.json packages/db/
COPY --chown=node:node packages/shared/package.json packages/shared/
COPY --chown=node:node packages/normaliser/package.json packages/normaliser/
# The root package is not selected: its devDependencies (vitest, typescript) and, through the
# workspace, the whole dashboard toolchain (next, sharp) would come along. tsx is a dependency of
# @aoe/api, so it lands in apps/api/node_modules/.bin.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --prod --filter @aoe/api... --filter @aoe/db... \
  && chown -R node:node /app/node_modules /app/apps /app/packages /app/tools
COPY --chown=node:node packages ./packages
COPY --chown=node:node apps/api ./apps/api
ENV NODE_ENV=production
USER node
EXPOSE 3001
CMD ["apps/api/node_modules/.bin/tsx", "apps/api/src/server.ts"]
