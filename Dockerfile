# syntax=docker/dockerfile:1
# One Dockerfile, one target per service: migrate, api, worker, web.
# The API and worker run TypeScript directly on Node 24 (built-in type stripping),
# so they have no build step. The web app is a standalone Next.js build.

ARG NODE_VERSION=24-alpine

FROM node:${NODE_VERSION} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ---- Dependencies (cached until a package.json or the lockfile changes) ----
FROM base AS deps
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/coingecko/package.json packages/coingecko/
COPY packages/db/package.json packages/db/
COPY packages/jobs/package.json packages/jobs/
COPY packages/market/package.json packages/market/
COPY packages/jupiter/package.json packages/jupiter/
COPY packages/exit-guard/package.json packages/exit-guard/
COPY packages/solana/package.json packages/solana/
RUN --mount=type=cache,target=/root/.npm \
    if [ -f package-lock.json ]; then npm ci; else npm install; fi

# ---- Server runtime shared by api, worker and migrate ----
FROM base AS server
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
USER node

FROM server AS migrate
CMD ["node", "packages/db/src/migrate.ts"]

FROM server AS api
EXPOSE 4000
CMD ["node", "apps/api/src/server.ts"]

FROM server AS worker
CMD ["node", "apps/worker/src/index.ts"]

# ---- Web: build ----
FROM deps AS web-build
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time.
# Never pass a secret here.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
# The clusters and RPCs come from .env through docker-compose: no default cluster here.
ARG NEXT_PUBLIC_SOLANA_NETWORK
ARG NEXT_PUBLIC_SOLANA_RPC_URL
ARG NEXT_PUBLIC_EXIT_GUARD_NETWORK
ARG NEXT_PUBLIC_EXIT_GUARD_RPC_URL
ARG NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_SOLANA_NETWORK=${NEXT_PUBLIC_SOLANA_NETWORK} \
    NEXT_PUBLIC_SOLANA_RPC_URL=${NEXT_PUBLIC_SOLANA_RPC_URL} \
    NEXT_PUBLIC_EXIT_GUARD_NETWORK=${NEXT_PUBLIC_EXIT_GUARD_NETWORK} \
    NEXT_PUBLIC_EXIT_GUARD_RPC_URL=${NEXT_PUBLIC_EXIT_GUARD_RPC_URL} \
    NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID=${NEXT_PUBLIC_EXIT_GUARD_PROGRAM_ID}
COPY apps/web ./apps/web
RUN npm run build -w @exit-liquidity/web

# ---- Web: runtime ----
FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
