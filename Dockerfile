# syntax=docker/dockerfile:1
# Global Karaoke — one image: the API/WebSocket server that also serves the web and admin apps.
#   docker build -t global-karaoke --build-arg GIT_SHA=$(git rev-parse --short=12 HEAD) .
#   docker run --env-file .env -p 4000:4000 -v gk-data:/app/data global-karaoke
# Settings (docs/DEPLOYMENT.md §4) are given at run time; nothing secret is built into the image.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 CI=1
# Behind a TLS-inspecting proxy, pass its certificate: --secret id=extra_ca,src=/path/to/ca.crt
RUN --mount=type=secret,id=extra_ca,target=/run/extra_ca.crt,required=false \
    NODE_EXTRA_CA_CERTS=$([ -s /run/extra_ca.crt ] && echo /run/extra_ca.crt) \
    sh -c 'npm install -g pnpm@10.28.0 && npm cache clean --force'
WORKDIR /app

# ---- build: install everything, build the two static apps and the server bundle ----------
FROM base AS build
# Dependency layer first: it is rebuilt only when a manifest or the lockfile changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY packages packages
RUN --mount=type=secret,id=extra_ca,target=/run/extra_ca.crt,required=false \
    NODE_EXTRA_CA_CERTS=$([ -s /run/extra_ca.crt ] && echo /run/extra_ca.crt) \
    pnpm install --frozen-lockfile

COPY . .
ARG GIT_SHA=unknown
ARG BUILD_TIME
ENV GIT_SHA=$GIT_SHA BUILD_TIME=$BUILD_TIME
RUN pnpm build
# Runtime dependencies of the server only (no Next.js, no test tools).
RUN --mount=type=secret,id=extra_ca,target=/run/extra_ca.crt,required=false \
    NODE_EXTRA_CA_CERTS=$([ -s /run/extra_ca.crt ] && echo /run/extra_ca.crt) \
    pnpm --filter @gk/server deploy --prod --legacy /deploy

# ---- runtime ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 PGLITE_DIR=/app/data/pglite
WORKDIR /app
# The repository layout is kept so the server finds the apps and the QA report where it expects them.
COPY --from=build /app/package.json ./package.json
COPY --from=build /deploy/node_modules apps/server/node_modules
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/out apps/web/out
COPY --from=build /app/apps/admin/out apps/admin/out
COPY --from=build /app/reports/qa/latest.json reports/qa/latest.json
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME /app/data
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]
