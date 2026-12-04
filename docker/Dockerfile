# syntax=docker/dockerfile:1.7
# =============================================================================
# BAHAU HRMS — Multi-Stage, Multi-Target Production Dockerfile
# Targets:
#   - api      : Express + Prisma + @node-rs/argon2 + DejaVu Unicode PDF fonts
#   - web      : Next.js 15 standalone (~180 MB)
#   - migrator : One-shot Prisma migration runner (+ optional staging seed)
# =============================================================================

ARG NODE_VERSION=22

# -----------------------------------------------------------------------------
# Stage 1: Base OS (Debian Bookworm Slim — glibc compatible for Prisma & argon2)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

# -----------------------------------------------------------------------------
# Stage 2: Full workspace dependencies (cached strictly by lockfile + manifests)
# -----------------------------------------------------------------------------
FROM base AS deps
ENV NODE_ENV=development

COPY package.json package-lock.json ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund

# -----------------------------------------------------------------------------
# Stage 3a: Build shared packages (contracts -> database + Prisma Client)
#           Cached independently so apps/api or apps/web edits skip this stage
# -----------------------------------------------------------------------------
FROM deps AS packages-builder
ENV NODE_ENV=production

COPY tsconfig.base.json ./
COPY packages ./packages

RUN npm run db:generate \
    && npm run build --workspace=@bahau/contracts \
    && npm run build --workspace=@bahau/database

# -----------------------------------------------------------------------------
# Stage 3b: Build Express API (fast cache hit when only apps/api changes)
# -----------------------------------------------------------------------------
FROM packages-builder AS api-builder

COPY apps/api ./apps/api

RUN npm run build --workspace=@bahau/api

# -----------------------------------------------------------------------------
# Stage 3c: Build Next.js standalone web app (independent of apps/api changes)
# -----------------------------------------------------------------------------
FROM packages-builder AS web-builder
ARG NEXT_PUBLIC_API_URL=""
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}

COPY apps/web ./apps/web

RUN npm run build --workspace=@bahau/web \
    && mkdir -p /app/apps/web/public

# -----------------------------------------------------------------------------
# Stage 4a: Production-only dependencies for API runtime
# -----------------------------------------------------------------------------
FROM base AS api-deps

COPY package.json package-lock.json ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --prefer-offline --no-audit --no-fund \
      --workspace=@bahau/contracts \
      --workspace=@bahau/database \
      --workspace=@bahau/api

# -----------------------------------------------------------------------------
# Stage 4b: Lean dependencies for Migrator (Prisma CLI + tsx, excludes web/api)
# -----------------------------------------------------------------------------
FROM base AS migrator-deps
ENV NODE_ENV=development

COPY package.json package-lock.json ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN --mount=type=cache,target=/root/.npm \
    npm ci --prefer-offline --no-audit --no-fund \
      --workspace=@bahau/contracts \
      --workspace=@bahau/database

# -----------------------------------------------------------------------------
# Target 1: API Runtime (Express + Prisma + Vietnamese Unicode PDF fonts)
# -----------------------------------------------------------------------------
FROM base AS api

# Install DejaVu fonts for Vietnamese Unicode payslip PDF generation (payslip-pdf.builder.ts)
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/storage/pki /app/storage/uploads /app/storage/exports \
    && chown -R node:node /app

COPY --from=api-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=packages-builder --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=packages-builder --chown=node:node /app/package.json ./package.json
COPY --from=packages-builder --chown=node:node /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=packages-builder --chown=node:node /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=packages-builder --chown=node:node /app/packages/database/package.json ./packages/database/package.json
COPY --from=packages-builder --chown=node:node /app/packages/database/dist ./packages/database/dist
COPY --from=api-builder --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=api-builder --chown=node:node /app/apps/api/dist ./apps/api/dist

USER node

ENV PORT=4000 \
    UPLOAD_STORAGE_DIR=/app/storage/uploads \
    PKI_KEYPAIR_PATH=/app/storage/pki/dau-keypair.json

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/v1/health').then(r => r.ok ? r.json() : Promise.reject(r.status)).then(j => process.exit(j?.data?.database === 'connected' ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/server.js"]

# -----------------------------------------------------------------------------
# Target 2: Web Runtime (Next.js standalone)
# -----------------------------------------------------------------------------
FROM base AS web

RUN chown -R node:node /app

COPY --from=web-builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node

ENV PORT=3000 \
    HOSTNAME=0.0.0.0

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/login').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/web/server.js"]

# -----------------------------------------------------------------------------
# Target 3: One-shot DB Migrator (Prisma CLI + migrations + optional staging seed)
# -----------------------------------------------------------------------------
FROM base AS migrator

RUN chown -R node:node /app

COPY --from=migrator-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=packages-builder --chown=node:node /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=packages-builder --chown=node:node /app/package.json ./package.json
COPY --from=packages-builder --chown=node:node /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=packages-builder --chown=node:node /app/packages/contracts ./packages/contracts
COPY --from=packages-builder --chown=node:node /app/packages/database ./packages/database

USER node

CMD ["npx", "prisma", "migrate", "deploy", "--schema=packages/database/prisma/schema.prisma"]
