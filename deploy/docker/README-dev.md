# ViauCloudy images - building, internals, smoke test

For NAS owners: [README.md](README.md). This page is for developers, CI and reviewers.

## Layout

```
.dockerignore                    build context filter (context = repository root)
deploy/
├── docker-compose.yml           the stack (db, server, web, caddy, cloudflared[profile tunnel])
├── docker-compose.{vaapi,nvidia,tmpfs,https,build}.yml   add-ons, chosen with COMPOSE_FILE in .env
├── .env.example                 every variable, documented
├── caddy/Caddyfile              reverse proxy (env driven: SITE_ADDRESS, TRUSTED_PROXIES)
├── scripts/                     install.sh, backup.sh, restore.sh, update.sh (+ _common.sh)
└── docker/
    ├── server.Dockerfile        ghcr.io/viaumarketing/viaucloudy-server
    ├── web.Dockerfile           ghcr.io/viaumarketing/viaucloudy-web
    ├── server/entrypoint.sh     PUID/PGID/TZ, GPU groups, ownership, privilege drop
    ├── server/healthcheck.mjs   GET /api/v1/health (no curl in the image)
    └── web/healthcheck.mjs      liveness probe for the Next server
```

The `deploy/` folder has the same layout as an installed NAS folder, so `cd deploy && cp .env.example .env &&
docker compose up -d` works from a checkout (data goes to `deploy/data/`, git-ignored).

## Building

BuildKit is required (Docker 23+ / buildx). Build context is always the repository root.

```bash
docker build -f deploy/docker/server.Dockerfile -t viaucloudy-server:local .
docker build -f deploy/docker/web.Dockerfile    -t viaucloudy-web:local .

# multi-arch, as CI publishes them (needs QEMU/binfmt or native arm64 builders)
docker buildx build --platform linux/amd64,linux/arm64 -f deploy/docker/server.Dockerfile \
  --build-arg VERSION=1.2.0 --build-arg REVISION=$(git rev-parse HEAD) \
  --build-arg CREATED=$(date -u +%Y-%m-%dT%H:%M:%SZ) -t ghcr.io/viaumarketing/viaucloudy-server:1.2.0 --push .
```

| Build arg | Image | Default | Meaning |
|---|---|---|---|
| `VERSION`, `REVISION`, `CREATED` | both | `dev`, `unknown`, empty | OCI labels; `VERSION` also becomes `APP_VERSION` (shown by `/api/v1/health`) |
| `NODE_VERSION` | both | `22` | node image tag (`node:<v>-bookworm-slim`) |
| `UBUNTU_VERSION` | server | `24.04` | runtime base |
| `NEXT_PUBLIC_BRAND_NAME` | web | empty (design-tokens brand) | baked into the client bundle |
| `API_INTERNAL_URL` | web | `http://server:4000` | target of Next's `/api/*` rewrite, **baked at build time** (see below) |
| `APT_HTTPS` | server | `false` | fetch Ubuntu packages over HTTPS (proxies that block plain HTTP) |

How the stages work:

- `manifests` copies only `package.json` files so the dependency layers stay cached while code changes.
- Dependencies are installed with the frozen lockfile, filtered to the app and its workspace deps, with
  `--config.node-linker=isolated`. The repo's `.npmrc` uses `node-linker=hoisted` for Expo/Metro, and a hoisted
  filtered install still installs *every* workspace app (620 MB of web deps in the server). The lockfile is the same
  in both modes. Side effect: an import of a package that is not declared in that app's `package.json` fails the
  image build. That is intended.
- server: `tsup` runs once on `$BUILDPLATFORM`; production `node_modules` (argon2 + sharp native binaries) are
  installed in a `$TARGETPLATFORM` stage. musl variants of sharp and non-Linux argon2 prebuilds are removed. A
  final `RUN` imports argon2 and sharp and runs ffmpeg, so a broken native module fails the build rather than the
  first start.
- web: `next build` (output `standalone`) on `$BUILDPLATFORM`; the tree is assembled with code owned by root and
  `apps/web/.next` owned by `node` (ISR/cache writes). Because `images.unoptimized` is set, the traced sharp
  binaries (built for the build machine) are dropped; if image optimisation is ever enabled, that step skips itself
  and sharp must be installed for the target platform.

### Behind a proxy / TLS-inspecting firewall

All hooks are optional and nothing from them ends up in the image:

```bash
docker buildx build --network host \
  --build-arg HTTPS_PROXY=$HTTPS_PROXY --build-arg https_proxy=$HTTPS_PROXY \
  --build-arg NO_PROXY=$NO_PROXY --build-arg no_proxy=$NO_PROXY \
  --build-arg APT_HTTPS=true \
  --secret id=ca,src=/path/to/corporate-ca-bundle.pem \
  -f deploy/docker/server.Dockerfile -t viaucloudy-server:local --load .
```

- `--network host` only when the proxy listens on the build host's loopback (e.g. `127.0.0.1:3128`).
- `HTTPS_PROXY`/`NO_PROXY` (and lower-case) are Docker's predefined proxy args: available to every `RUN`,
  excluded from `docker history`, not persisted in the image config.
- `--secret id=ca` (PEM bundle incl. the public roots if the proxy does not intercept every host) is mounted
  only for the steps that download: `NODE_EXTRA_CA_CERTS` for corepack/pnpm, `Acquire::https::CaInfo` for apt.
  It is never copied into a layer; the runtime trust store is the stock `ca-certificates`.
- `APT_HTTPS=true` switches the Ubuntu sources to `https://` for the install step and restores them afterwards.
  The value is visible in `docker history` (it is an ordinary build arg), nothing else is.

Exact commands used to verify the images in the development sandbox (proxy on `127.0.0.1:44083`, CA bundle at
`/root/.ccr/ca-bundle.crt`, registry.npmjs.org intercepted directly):

```bash
P="--platform linux/amd64 --network host --build-arg HTTPS_PROXY=$HTTPS_PROXY --build-arg https_proxy=$HTTPS_PROXY \
   --secret id=ca,src=/root/.ccr/ca-bundle.crt"
docker buildx build $P --build-arg APT_HTTPS=true -f deploy/docker/server.Dockerfile -t viaucloudy-server:dev --load .
docker buildx build $P -f deploy/docker/web.Dockerfile -t viaucloudy-web:dev --load .
```

With compose, build the images like this and tag them `viaucloudy-server:local` / `viaucloudy-web:local`; the
`docker-compose.build.yml` add-on then uses them as they are (`docker compose up -d`, without `--build`).

## Image reference

Measured (linux/amd64, November 2026): **server 1.18 GB** unpacked / **289 MB** compressed (ffmpeg + VA drivers
~550 MB, of which mesa's LLVM for AMD is 137 MB; Node 125 MB; node_modules 124 MB). **web 352 MB** / **84 MB**.

**server** (`ubuntu:24.04` + Node 22 binary from the official image + ffmpeg 6.1.1 from Ubuntu):

- Encoders: `h264/hevc/av1/vp8/vp9/mpeg2/mjpeg_vaapi`, `h264/hevc/av1/vp9/mpeg2/mjpeg_qsv` (oneVPL),
  `h264/hevc/av1_nvenc`; filters `scale_vaapi`, `scale_qsv`, `scale_cuda`, `zscale`, `tonemap`, `overlay`.
  This is the same ffmpeg build the server's ffmpeg tests use (Ubuntu 24.04), so Debian bookworm was not used:
  its ffmpeg 5.1 has no oneVPL QSV (Intel 11th gen / N100+) and an older Intel driver.
- VA drivers: mesa (AMD, all archs); on amd64 also `intel-media-va-driver-non-free` (iHD, Broadwell to Meteor
  Lake / Arc), `i965-va-driver-shaders`, `libmfx-gen1.2` + `libmfx1` (QSV runtimes). NVIDIA libraries come from
  the NVIDIA Container Toolkit at run time (`NVIDIA_DRIVER_CAPABILITIES=compute,video,utility` is preset).
- Also `tini` (PID 1), `vainfo`, `tzdata`, `fonts-dejavu-core`, `ca-certificates`.
- Layout: `/app/apps/server/{dist,drizzle,package.json,node_modules}` + `/app/node_modules/.pnpm`;
  `runMigrations` finds `../drizzle` from `dist/`.
- Env defaults: `NODE_ENV=production HOST=0.0.0.0 PORT=4000 CONFIG_DIR=/config TRANSCODE_DIR=/transcode
  MEDIA_ROOTS=/media PUID=1000 PGID=1000`. `VOLUME /config`, `EXPOSE 4000`.
- Entrypoint (root start): validates PUID/PGID, applies TZ, maps the `viaucloudy` user (uid/gid 1000 in the
  image) to PUID/PGID, adds the gids owning `/dev/dri/renderD*`, `/dev/dri/card*`, `/dev/nvidia*`, `/dev/kfd`
  plus `group_add` groups, chowns only mismatched files in `CONFIG_DIR` and `TRANSCODE_DIR` (`find -xdev`,
  refuses paths overlapping `MEDIA_ROOTS`), checks write/GPU access as the target user, then
  `exec setpriv --reuid --regid --groups --inh-caps=-all`. Non-root start (`--user`): only warns about unwritable
  folders. `PUID=0` runs as root (with a warning). Optional `UMASK`.
- Healthcheck: `node /usr/local/lib/viaucloudy-healthcheck.mjs` → HTTP 200 from `/api/v1/health` (503 while the
  database is unreachable). Interval 30s, start period 2m.

**web** (`node:22-bookworm-slim`, user `node`): `HOSTNAME=0.0.0.0 PORT=3000 API_INTERNAL_URL=http://server:4000`,
`CMD node server.js` in `/app/apps/web`. Healthcheck = any HTTP answer for `/_next/static/healthcheck` (a plain
404, renders nothing and never calls the API), so a media-server outage does not mark the web container unhealthy.

**API_INTERNAL_URL**: Next 16 serialises `rewrites()` at build time into `routes-manifest.json`,
`required-server-files.json` and the config embedded in `server.js`; changing the env var at run time does not
change the rewrite. In the stack Caddy sends `/api/*` straight to the server, so the rewrite is only a fallback
and the build default `http://server:4000` matches the compose service. Server-side code that reads
`process.env.API_INTERNAL_URL` at request time does get the runtime value (set in the image and in compose).

**Proxy chain / client IP**: Caddy resolves the visitor IP (`trusted_proxies` = `TRUSTED_PROXIES`, default private
ranges + 100.64.0.0/10, `trusted_proxies_strict`) and sends exactly one value upstream
(`X-Forwarded-For: {client_ip}`, `X-Real-IP`). The server runs with `TRUST_PROXY=1`, which is correct both for
the current boolean parser (`1` = true) and for a hop-count parser (trust only Caddy). The server port is not
published; only the compose networks reach it. The database sits on an `internal` network with the server only.

## Smoke test (reviewer)

Use a free port (examples use 18573) and a scratch folder; nothing touches `deploy/` itself.

```bash
# 0. lint + compose matrix (all 32 add-on combinations x tunnel profile)
shellcheck -x deploy/scripts/*.sh deploy/docker/server/entrypoint.sh
cd deploy && sed -e 's/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=x1/' -e 's|^MEDIA_PATH=$|MEDIA_PATH=/srv|' \
  -e 's|^PUBLIC_URL=$|PUBLIC_URL=http://h:8080|' .env.example > /tmp/vc.env
for m in $(seq 0 31); do f=(-f docker-compose.yml); i=0; for o in vaapi nvidia tmpfs https build; do
  (( m >> i & 1 )) && f+=(-f docker-compose.$o.yml); i=$((i+1)); done
  for p in "" tunnel; do COMPOSE_PROFILES=$p docker compose --env-file /tmp/vc.env "${f[@]}" config -q || echo "FAIL $m $p"; done
done; cd ..

# 1. images (see "Building"), then make the stack use them
docker tag viaucloudy-server:dev ghcr.io/viaumarketing/viaucloudy-server:smoke
docker tag viaucloudy-web:dev    ghcr.io/viaumarketing/viaucloudy-web:smoke

# 2. server image alone against an existing Postgres (here on the host)
docker run -d --name vc-smoke --network host -e PORT=4510 -e PUID=1234 -e PGID=2345 -e TZ=Europe/Amsterdam \
  -e DATABASE_URL=postgres://postgres@127.0.0.1:5432/vc_docker_smoke -e PGPASSWORD=postgres \
  -e PUBLIC_URL=http://localhost:8080 -v /tmp/vc/config:/config -v /tmp/vc/transcode:/transcode \
  viaucloudy-server:dev
curl -s localhost:4510/api/v1/health              # {"status":"ok",...,"database":"ok"}
docker top vc-smoke -eo user,uid,gid,args         # node runs as 1234:2345, tini as root
docker run --rm viaucloudy-server:dev sh -c "ffmpeg -hide_banner -encoders | grep -E 'vaapi|qsv|nvenc'"
docker rm -f vc-smoke

# 3. full stack via the installer
mkdir -p /tmp/vc-media/Movies
sudo ./deploy/scripts/install.sh --yes --no-start --dir /tmp/vc-stack --media /tmp/vc-media --port 18573 \
  --public-url http://127.0.0.1:18573 --hw none --version smoke
cd /tmp/vc-stack && docker compose up -d && docker compose ps     # db/server/web healthy, caddy up
curl -s http://127.0.0.1:18573/api/v1/health
curl -sI http://127.0.0.1:18573/                                    # security headers, Via: 1.1 Caddy
curl -s -X POST http://127.0.0.1:18573/api/v1/auth/register -H 'content-type: application/json' \
  -d '{"email":"owner@example.com","password":"correct-horse-9","device":{"name":"curl","platform":"web"}}'
sudo ./scripts/backup.sh --keep 2 && sudo ./scripts/restore.sh --yes latest
docker compose logs caddy | grep access           # ?token= values appear as REDACTED

# 4. update.sh without a registry: build add-on + local tags (pull skips buildable services)
docker tag viaucloudy-server:dev viaucloudy-server:local && docker tag viaucloudy-web:dev viaucloudy-web:local
echo 'COMPOSE_FILE=docker-compose.yml:docker-compose.build.yml' >> .env && sudo ./scripts/update.sh

# 5. tear down
docker compose down -v && cd / && sudo rm -rf /tmp/vc-stack /tmp/vc-media /tmp/vc
```

With hardware available also check: `docker compose exec server vainfo --display drm --device
/dev/dri/renderD128` (vaapi add-on) and `docker compose exec server nvidia-smi` (nvidia add-on), and play a title
with HW_ACCEL set. The entrypoint log line `starting as uid ..., groups ...` must include the render group.

## Notes and caveats

- Switching an existing install to the tmpfs add-on needs `docker compose up -d --renew-anon-volumes` once:
  compose keeps the previous container's mount at the same target when it recreates the container.
- The server logs every request at `info`, so the 30 s healthcheck adds two log lines per probe (rotated by the
  json-file limits in compose: 5 x 10 MB per container).
- Optional server variables are passed as bare names (`- TMDB_API_KEY`): compose omits them unless they are set
  in `.env`, so empty strings never reach the server's zod validation.
- `PGPASSWORD` carries the database password (pg falls back to it when `DATABASE_URL` has none), so any
  characters `.env` can hold work without URL-encoding.
