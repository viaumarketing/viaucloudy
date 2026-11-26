# syntax=docker/dockerfile:1
#
# ViauCloudy web app (storefront, web player, admin) - Next.js standalone server.
#
#   docker build -f deploy/docker/web.Dockerfile -t viaucloudy-web .              (run from the repository root)
#
# Build arguments (baked into the JavaScript at build time):
#   NEXT_PUBLIC_BRAND_NAME   brand shown in titles / UI (default: the ViauCloudy brand from design-tokens)
#   API_INTERNAL_URL         server origin for Next's /api rewrite (default http://server:4000, the compose
#                            service). In the compose stack Caddy routes /api/* to the server before it reaches
#                            Next, so the rewrite only matters when the web container is used without the proxy.
#                            Server-side code that reads process.env.API_INTERNAL_URL gets the RUNTIME value.
#
# The Next build output is platform independent, so it is built once on the build machine (BUILDPLATFORM)
# and copied into a runtime image for each target platform. Proxy / CA build hooks: see server.Dockerfile
# and deploy/docker/README-dev.md.

ARG NODE_VERSION=22

# ---------------------------------------------------------------------------------------------------------
# Workspace manifests only (keeps the dependency layer cached while source code changes).
# ---------------------------------------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS manifests
WORKDIR /src
COPY apps/web/package.json apps/web/package.json
COPY packages packages
RUN mkdir -p /manifests \
 && find apps packages -mindepth 2 -maxdepth 2 -name package.json -exec cp --parents -t /manifests {} +

# ---------------------------------------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_update_notifier=false NEXT_TELEMETRY_DISABLED=1
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# pnpm version = "packageManager" in package.json
RUN --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && corepack enable && corepack install
COPY --from=manifests /manifests/ ./
# node-linker=isolated: installs only the web app and its workspace dependencies (the repo's hoisted
# layout exists for Expo/Metro and would install every app in the workspace). Same frozen lockfile.
RUN --mount=type=cache,id=viaucloudy-pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && pnpm install --frozen-lockfile --config.node-linker=isolated --store-dir=/pnpm/store \
      --filter "@viaucloudy/web..."
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web

ARG NEXT_PUBLIC_BRAND_NAME=
ARG API_INTERNAL_URL=http://server:4000
RUN if [ -z "$NEXT_PUBLIC_BRAND_NAME" ]; then unset NEXT_PUBLIC_BRAND_NAME; fi \
 && mkdir -p apps/web/public \
 && pnpm --filter @viaucloudy/web build \
 && test -f apps/web/.next/standalone/apps/web/server.js \
    # Assemble the runtime tree: code owned by root, .next (cache / ISR output) writable by "node" (1000).
 && mkdir -p /out \
 && cp -a apps/web/.next/standalone/. /out/ \
 && cp -a apps/web/.next/static /out/apps/web/.next/static \
 && cp -a apps/web/public /out/apps/web/public \
 && mkdir -p /out/apps/web/.next/cache \
 && chown -R 1000:1000 /out/apps/web/.next \
    # With images.unoptimized (artwork is resized by the media server) Next never loads sharp: drop the
    # traced binaries, which were installed for the build machine and would be wrong on other platforms.
 && if grep -Eq '"unoptimized": ?true' /out/apps/web/.next/required-server-files.json; then \
      rm -rf /out/node_modules/.pnpm/sharp@* /out/node_modules/.pnpm/@img+* \
      && find /out/node_modules /out/apps/web/node_modules -xtype l -delete; \
    fi

# ---------------------------------------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime

ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=
LABEL org.opencontainers.image.title="ViauCloudy web" \
      org.opencontainers.image.description="ViauCloudy website: storefront, streaming web app and admin dashboard (Next.js)" \
      org.opencontainers.image.vendor="ViauCloudy" \
      org.opencontainers.image.source="https://github.com/viaumarketing/viaucloudy" \
      org.opencontainers.image.url="https://github.com/viaumarketing/viaucloudy" \
      org.opencontainers.image.documentation="https://github.com/viaumarketing/viaucloudy/tree/main/deploy" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}"

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    API_INTERNAL_URL=http://server:4000 \
    APP_VERSION=${VERSION}

WORKDIR /app
COPY --from=build /out/ ./
COPY --chmod=0644 deploy/docker/web/healthcheck.mjs /usr/local/lib/viaucloudy-healthcheck.mjs

WORKDIR /app/apps/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=5s --retries=3 \
  CMD ["node", "/usr/local/lib/viaucloudy-healthcheck.mjs"]
CMD ["node", "server.js"]
