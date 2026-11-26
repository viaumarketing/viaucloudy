# syntax=docker/dockerfile:1
#
# ViauCloudy media server: Node 22 + ffmpeg with hardware transcoding (VAAPI, Intel Quick Sync, NVIDIA NVENC).
#
#   docker build -f deploy/docker/server.Dockerfile -t viaucloudy-server .        (run from the repository root)
#
# Stages: the JavaScript bundle is built once on the build machine (BUILDPLATFORM); the production
# node_modules - with the argon2 and sharp native binaries - are installed for the TARGET platform, so
# `docker buildx build --platform linux/amd64,linux/arm64` produces correct images for both.
#
# The runtime is Ubuntu 24.04 LTS rather than Debian bookworm: its ffmpeg 6.1 has QSV through oneVPL (Intel
# 11th gen / N100 and newer), AV1 VAAPI and scale_cuda, its Intel media driver 24.1 covers up to Meteor Lake /
# Arc, and it is the same ffmpeg build the server's ffmpeg tests run against. Node is copied from the
# official node image.
#
# Optional build hooks for corporate proxies / TLS-inspecting firewalls (nothing of it ends up in the image,
# see deploy/docker/README-dev.md):
#   --build-arg HTTPS_PROXY=http://proxy:3128      standard proxy args, passed to RUN steps by Docker
#   --secret id=ca,src=/path/to/ca-bundle.pem      extra CA bundle (PEM) trusted by apt, corepack and pnpm
#   --build-arg APT_HTTPS=true                     download Ubuntu packages over HTTPS instead of HTTP

ARG NODE_VERSION=22
ARG UBUNTU_VERSION=24.04

# ---------------------------------------------------------------------------------------------------------
# Workspace manifests only (keeps the dependency layers cached while source code changes).
# ---------------------------------------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS manifests
WORKDIR /src
COPY apps/server/package.json apps/server/package.json
COPY packages packages
RUN mkdir -p /manifests \
 && find apps packages -mindepth 2 -maxdepth 2 -name package.json -exec cp --parents -t /manifests {} +

# ---------------------------------------------------------------------------------------------------------
# Build: install all server dependencies and bundle dist/index.js with tsup (platform independent).
# ---------------------------------------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_update_notifier=false
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# pnpm version = "packageManager" in package.json
RUN --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && corepack enable && corepack install
COPY --from=manifests /manifests/ ./
# node-linker=isolated: the repo uses a hoisted node_modules for Expo/Metro, which would install every
# workspace app; the isolated layout installs only the server and its workspace dependencies (same lockfile).
RUN --mount=type=cache,id=viaucloudy-pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && pnpm install --frozen-lockfile --config.node-linker=isolated --store-dir=/pnpm/store \
      --filter "@viaucloudy/server..."
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/server apps/server
RUN pnpm --filter @viaucloudy/server build \
 && test -f apps/server/dist/index.js \
 && test -f apps/server/drizzle/meta/_journal.json

# ---------------------------------------------------------------------------------------------------------
# Production dependencies for the TARGET platform (native argon2 / sharp binaries).
# ---------------------------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS prod-deps
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_update_notifier=false
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && corepack enable && corepack install
COPY --from=manifests /manifests/ ./
RUN --mount=type=cache,id=viaucloudy-pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=ca,mode=0444 \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
 && pnpm install --prod --frozen-lockfile --config.node-linker=isolated --store-dir=/pnpm/store \
      --filter "@viaucloudy/server..." \
    # Workspace packages are bundled into dist/ by tsup; drop their links and binaries the image never loads
    # (musl builds of sharp, argon2 prebuilds for other operating systems).
 && rm -rf apps/server/node_modules/@viaucloudy \
 && find node_modules/.pnpm -mindepth 1 -maxdepth 1 -type d -name '@img+sharp-*linuxmusl*' -exec rm -rf {} + \
 && find node_modules/.pnpm -mindepth 5 -maxdepth 5 -type d -path '*/argon2/prebuilds/*' ! -name 'linux-*' -exec rm -rf {} + \
 && find node_modules apps/server/node_modules -xtype l -delete

# ---------------------------------------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS node-bin

FROM ubuntu:${UBUNTU_VERSION} AS runtime
ARG TARGETARCH
ARG APT_HTTPS=false
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# ffmpeg + VA-API drivers: mesa (AMD Radeon) on every architecture; Intel iHD (Broadwell and newer, incl.
# Quick Sync encoding), i965 (older Intel) and the oneVPL / Media SDK runtimes for Quick Sync on amd64.
# NVIDIA libraries are injected at run time by the NVIDIA Container Toolkit.
RUN --mount=type=secret,id=ca,mode=0444 <<'EOF'
set -euxo pipefail
sources=/etc/apt/sources.list.d/ubuntu.sources
cp "$sources" /tmp/ubuntu.sources.orig
if [ "$APT_HTTPS" = "true" ]; then sed -i 's|http://|https://|g' "$sources"; fi
apt_opts=(-o APT::Install-Recommends=false -o APT::Install-Suggests=false)
if [ -s /run/secrets/ca ]; then apt_opts+=(-o Acquire::https::CaInfo=/run/secrets/ca); fi
packages=(ca-certificates tzdata tini ffmpeg libva-drm2 vainfo mesa-va-drivers fonts-dejavu-core)
if [ "$TARGETARCH" = "amd64" ]; then
  packages+=(intel-media-va-driver-non-free i965-va-driver-shaders libvpl2 libmfx-gen1.2 libmfx1)
fi
export DEBIAN_FRONTEND=noninteractive
apt-get "${apt_opts[@]}" update
apt-get "${apt_opts[@]}" install -y "${packages[@]}"
apt-get clean
rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /var/log/apt /var/log/dpkg.log
mv /tmp/ubuntu.sources.orig "$sources"
# uid/gid 1000 belong to the app user (the base image ships an "ubuntu" user with those ids).
userdel --remove ubuntu 2>/dev/null || true
groupadd --gid 1000 viaucloudy
useradd --uid 1000 --gid 1000 --home-dir /home/viaucloudy --create-home --shell /usr/sbin/nologin viaucloudy
mkdir -p /config /transcode /media
chown viaucloudy:viaucloudy /config /transcode
EOF

COPY --from=node-bin /usr/local/bin/node /usr/local/bin/node

WORKDIR /app/apps/server
COPY --from=prod-deps /src/node_modules /app/node_modules
COPY --from=prod-deps /src/apps/server/node_modules /app/apps/server/node_modules
COPY --from=build /src/apps/server/package.json ./package.json
COPY --from=build /src/apps/server/drizzle ./drizzle
COPY --from=build /src/apps/server/dist ./dist
COPY --chmod=0755 deploy/docker/server/entrypoint.sh /usr/local/bin/viaucloudy-entrypoint
COPY --chmod=0644 deploy/docker/server/healthcheck.mjs /usr/local/lib/viaucloudy-healthcheck.mjs

# Fail the build early if a native module or ffmpeg cannot load on the target platform.
RUN node --version \
 && node --input-type=module -e "await import('argon2'); const { default: sharp } = await import('sharp'); console.log('sharp/libvips', sharp.versions.vips)" \
 && ffmpeg -hide_banner -version | head -n 1

ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=
LABEL org.opencontainers.image.title="ViauCloudy server" \
      org.opencontainers.image.description="ViauCloudy media server and API: library scanning, metadata, HLS streaming with hardware transcoding, accounts and subscriptions" \
      org.opencontainers.image.vendor="ViauCloudy" \
      org.opencontainers.image.source="https://github.com/viaumarketing/viaucloudy" \
      org.opencontainers.image.url="https://github.com/viaumarketing/viaucloudy" \
      org.opencontainers.image.documentation="https://github.com/viaumarketing/viaucloudy/tree/main/deploy" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}"

ENV NODE_ENV=production \
    APP_VERSION=${VERSION} \
    HOST=0.0.0.0 \
    PORT=4000 \
    CONFIG_DIR=/config \
    TRANSCODE_DIR=/transcode \
    MEDIA_ROOTS=/media \
    PUID=1000 \
    PGID=1000 \
    NVIDIA_DRIVER_CAPABILITIES=compute,video,utility

VOLUME ["/config"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m --start-interval=5s --retries=3 \
  CMD ["node", "/usr/local/lib/viaucloudy-healthcheck.mjs"]
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/viaucloudy-entrypoint"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
