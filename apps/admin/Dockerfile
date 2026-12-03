# syntax=docker/dockerfile:1
# Back-office image (design decision 25). Build from the repository root:
#   docker build -f apps/admin/Dockerfile -t dartclub-admin .

ARG NODE_IMAGE=node:24-alpine

# ---- Dependencies + build ---------------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

# Install with only the manifests first, for better layer caching.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/admin/package.json apps/admin/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @dartclub/admin...

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/admin apps/admin
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
RUN pnpm --filter @dartclub/admin build

# ---- Runtime ----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

# Standalone server, traced from the monorepo root, plus static assets.
COPY --from=build --chown=node:node /repo/apps/admin/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build --chown=node:node /repo/apps/admin/public ./apps/admin/public

# Run as the unprivileged "node" user that ships with the image.
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/admin/server.js"]
