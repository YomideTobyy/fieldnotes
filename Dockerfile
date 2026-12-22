# syntax=docker/dockerfile:1.7
#
# FieldNotes production images, built from one file with four targets:
#
#   api      the NestJS API                 docker build --target api .
#   worker   the background worker (BullMQ)  docker build --target worker .
#   web      the Next.js dashboard           docker build --target web .
#   migrate  runs `prisma migrate deploy`    docker build --target migrate .
#
# All four start from the same "build" stage, so the workspace is compiled once.
# The final images hold only what runs: compiled code and production
# dependencies, no sources, no TypeScript, no test tools. They run as the
# unprivileged "node" user. docker-compose.prod.yml builds and starts them.

ARG NODE_IMAGE=node:22.23.5-bookworm-slim

# --- base: Node + pnpm (the version pinned in package.json) -------------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
WORKDIR /repo

# --- build: install everything (except the phone app) and compile ------------
FROM base AS build
# Prisma's migration engine needs OpenSSL.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY . .
# Only the server apps and what they depend on ("..."), not the Expo app.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile \
      --filter "@fieldnotes/api..." --filter "@fieldnotes/worker..." --filter "@fieldnotes/web..."
# Next.js copies exactly the files the dashboard needs into .next/standalone.
ENV NEXT_OUTPUT_STANDALONE=1
RUN pnpm --filter "@fieldnotes/api..." --filter "@fieldnotes/worker..." --filter "@fieldnotes/web..." build

# --- production dependencies, one tree per app --------------------------------
# --ignore-scripts: nothing is compiled here. argon2 ships a ready-made Linux
# binary (prebuilds/), and the workspace packages are already built above.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/

FROM manifests AS api-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@fieldnotes/api..."

FROM manifests AS worker-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@fieldnotes/worker..."

# --- runtime base -----------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    APP_ENV=production
WORKDIR /app
# Uploaded recordings and export files live here (a named volume in compose).
RUN mkdir -p /data/storage/exports /data/storage/recordings && chown -R node:node /data

# --- api ----------------------------------------------------------------------
FROM runtime AS api
# Code and dependencies belong to root and are read-only for the app's user.
COPY --from=api-deps /repo/node_modules ./node_modules
COPY --from=api-deps /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=api-deps /repo/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=api-deps /repo/packages/db/node_modules ./packages/db/node_modules
COPY package.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/packages/db/dist packages/db/dist
COPY --from=build /repo/apps/api/dist apps/api/dist
ENV API_PORT=3000 \
    EXPORTS_DIR=/data/storage/exports \
    RECORDINGS_DIR=/data/storage/recordings
USER node
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/main.js"]

# --- worker -------------------------------------------------------------------
FROM runtime AS worker
COPY --from=worker-deps /repo/node_modules ./node_modules
COPY --from=worker-deps /repo/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=worker-deps /repo/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=worker-deps /repo/packages/db/node_modules ./packages/db/node_modules
COPY package.json ./
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/packages/db/dist packages/db/dist
COPY --from=build /repo/apps/worker/dist apps/worker/dist
ENV EXPORTS_DIR=/data/storage/exports \
    RECORDINGS_DIR=/data/storage/recordings \
    WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat
USER node
WORKDIR /app/apps/worker
# No web server to ask: the worker touches a file every 15 s once it is
# connected and taking jobs; healthy while that file is under a minute old.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "const s=require('node:fs').statSync(process.env.WORKER_HEARTBEAT_FILE,{throwIfNoEntry:false});process.exit(s&&Date.now()-s.mtimeMs<60000?0:1)"]
CMD ["node", "--enable-source-maps", "dist/main.js"]

# --- web ----------------------------------------------------------------------
FROM runtime AS web
# The standalone output already contains the few node_modules the server needs.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# Files served as they are: the icons (icons/) and the logo (brand/), from pnpm brand:build.
COPY --from=build /repo/apps/web/public ./apps/web/public
ENV PORT=3001 \
    HOSTNAME=0.0.0.0
# Next.js writes its page cache here; the rest of the image stays read-only.
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/login').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]

# --- migrate: a one-off job, never a long-running service ------------------------
# Applies the committed migrations (prisma migrate deploy) and exits. It never
# creates migrations and never resets data (that would be migrate dev/reset).
FROM build AS migrate
WORKDIR /repo/packages/db
USER node
# Prisma's own command, not through pnpm: this container has no internet
# (it lives on the internal network), and pnpm would try to download itself.
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]
