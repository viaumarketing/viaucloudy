# ViauCloudy images - building, internals, smoke test

For NAS owners: [../README.md](../README.md). This page is for developers, CI and reviewers.

## Layout

```
.dockerignore                    build context filter (context = repository root)
deploy/
├── README.md, guides/           the NAS guides (shipped in the release bundle; README.md is downloaded by install.sh)
├── docker-compose.yml           the stack (db, server, web, caddy, cloudflared[profile tunnel])
├── docker-compose.{vaapi,nvidia,tmpfs,https,tunnel,nas-proxy,build}.yml   add-ons: COMPOSE_FILE in .env on the
│                                command line, an `include:` wrapper in NAS container apps
├── .env.example                 every variable, documented
├── caddy/Caddyfile              reverse proxy (env driven: SITE_ADDRESS, TRUSTED_PROXIES)
├── db/healthcheck.sh            db healthcheck; creates / checks the server's non-superuser database user
├── scripts/                     install.sh, backup.sh, restore.sh, update.sh (+ _common.sh)
└── docker/
    ├── server.Dockerfile        ghcr.io/viaumarketing/viaucloudy-server
    ├── web.Dockerfile           ghcr.io/viaumarketing/viaucloudy-web
    ├── server/entrypoint.sh     PUID/PGID/TZ, GPU groups, ownership, privilege drop
    ├── server/healthcheck.mjs   GET /api/v1/health (no curl in the image)
    ├── web/healthcheck.mjs      liveness probe for the Next server
    └── smoke-stack.sh           end-to-end test of the whole stack (see "Smoke test")
```

`deploy/docker/` and `docker-compose.build.yml` are left out of the release bundle
(`.github/scripts/build-deploy-bundle.sh`); everything else in `deploy/` is what a NAS user gets - but only
files tracked by git, so a new add-on file must be committed before it is released.

`docker-compose.tunnel.yml` is just `cloudflared: profiles: !reset []` (Compose 2.24.4+). NAS container apps cannot
set `COMPOSE_PROFILES`, and with an explicit `-f` or an `include:` wrapper Compose ignores `COMPOSE_FILE` and
`COMPOSE_PROFILES` from `.env` (`profiles: []` without `!reset` does not work). Nothing in the deployment may rely
on those two variables for NAS app users.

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
- Entrypoint (root start): drops environment variables that are set but empty (an uncommented `HW_ACCEL=` in
  `.env` would otherwise fail the server's zod validation), validates PUID/PGID (decimal, leading zeros removed,
  max 4294967294), refuses a read-only `CONFIG_DIR`/`TRANSCODE_DIR` with a clear message, applies TZ (zone names
  only), maps the `viaucloudy` user (uid/gid 1000 in the image) to PUID/PGID, adds the gids owning
  `/dev/dri/renderD*`, `/dev/dri/card*`, `/dev/nvidia*`, `/dev/kfd` plus `group_add` groups, chowns only
  mismatched files in `CONFIG_DIR` and `TRANSCODE_DIR` (`find -xdev`, refuses paths overlapping `MEDIA_ROOTS`),
  checks write/GPU access as the target user, then `exec setpriv --reuid --regid --groups --inh-caps=-all`.
  Root needs only `CHOWN DAC_READ_SEARCH SETUID SETGID` plus `KILL` (without it tini cannot forward `docker stop`
  to the uid-PUID server and the container dies without a graceful shutdown). Non-root start (`--user`): only
  warns about unwritable folders. `PUID=0` runs as root (with a warning) after making both folders root-owned.
  Optional `UMASK`. Edge cases are exercised by hand with `docker run` (leading zeros, non-numeric/out-of-range
  ids, `:ro` config, files owned by another uid with mode 0700, `--user`, fake render nodes with a non-root
  group and with root:root 0660, `--group-add`, path-like TZ).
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

**TMDB logo (`TMDB_LOGO_URL`)**: runtime environment of the web container, no build arg. The footer / About page
attribution loads `/attribution/tmdb-logo`, a route handler that reads `TMDB_LOGO_URL` per request and redirects
to it (only `https://` / `http://` URLs and paths on the site; without one it answers 204 No Content and the
labelled placeholder stays). Compose passes it from `.env` when set. `NEXT_PUBLIC_TMDB_LOGO_URL` still works as a build-time fallback for self-built images, but the
Dockerfile does not declare it: use the runtime variable. See `apps/web/src/components/marketing/ATTRIBUTION.md`.

**Proxy chain / client IP**: the media server rate-limits sign-in, registration and TV codes per client address,
so that address must not be forgeable. Caddy has three entrances:

| Listener | Published | Trusts `X-Forwarded-For` from | Used by |
|---|---|---|---|
| `SITE_ADDRESS` (default `:8080`, or `:443` + `:80` with a domain) | yes (`HTTP_PORT`, https add-on) | `TRUSTED_PROXIES` only (default: nobody) | LAN, Tailscale, port forwarding, another reverse proxy |
| `:8090` | never | `private_ranges` = containers on the stack network | cloudflared (`http://caddy:8090`), sidecar proxies |
| `:8091` | `127.0.0.1` only (`docker-compose.nas-proxy.yml`, `NAS_PROXY_PORT`) | `172.16.0.0/12` = Docker's gateway / stack containers | a reverse proxy on the NAS itself (DSM: `http://127.0.0.1:8091`), a proxy container joined to the network (`http://caddy:8091`) |

Both use `trusted_proxies_strict` and `client_ip_headers X-Forwarded-For`, and send exactly one value upstream
(`X-Forwarded-For: {client_ip}`, `X-Real-IP`). The server runs with `TRUST_PROXY=1`, a hop count
(`apps/server/src/config.ts`: `true` trusts every hop, `false` / `0` none, a comma-separated list trusts proxies at
those IPs / CIDRs): only the nearest hop, Caddy, is trusted, so the client address is the one `X-Forwarded-For`
value Caddy sends and anything a client put further left is ignored. Fastify 5 would treat a bare number as "trust
nobody", so `app.ts` passes it as a function (`hop < 1`). The server port is not published, only containers of the
stack reach it, and Caddy overwrites the header. The previous default (`private_ranges 100.64.0.0/10` on the published port)
let any LAN or tailnet client choose a new address per request and escape the limit; the smoke test checks this.
HSTS is sent for TLS terminated by Caddy, or when a *trusted* proxy says `X-Forwarded-Proto: https`
(`vars trusted_proxy true`), never for plain HTTP. Behind Docker's userland proxy (connections to 127.0.0.1, IPv6
clients when the network has no IPv6, some rootless setups) every client appears as the network gateway: safe, but
all visitors then share one limit. That is also why a proxy on the NAS must not be handled by trusting
`172.16.0.0/12` on the published port (the advice of older guides): the gateway address then covers every
userland-proxied client, so IPv6 / loopback clients could forge `X-Forwarded-For`. `:8091` trusts that range on a
listener only the NAS's loopback (and stack containers) can reach; it does not trust 10/8 or 192.168/16, so the
LAN address a proxy like DSM appends always ends the strict right-to-left walk. `install.sh` (re-run) and
`update.sh` warn when `TRUSTED_PROXIES` still holds a 172.16.0.0/12 address.

**Database users**: the image's `POSTGRES_USER` (`viaucloudy`) is the cluster's bootstrap superuser and keeps no
password, so it only works over the container's local socket (`docker exec`, the helper scripts; `pg_hba` trusts
local connections). The server connects as `viaucloudy_app` (`DATABASE_URL`, password `POSTGRES_PASSWORD`), which
owns the database and its objects but is `NOSUPERUSER NOCREATEDB NOCREATEROLE`: no `COPY ... PROGRAM`, no server
files, only trusted extensions (`pg_trgm` is one). `db/healthcheck.sh` (the db healthcheck, mounted read-only)
creates it on a fresh install and moves existing installs over in one transaction: `ALTER DATABASE ... OWNER`,
then `ALTER ... OWNER` for every schema, table/view/sequence, type and routine the superuser owned outside the
system schemas (`REASSIGN OWNED` refuses the bootstrap superuser; extension members stay), then
`ALTER ROLE viaucloudy PASSWORD NULL`. Its sessions run with `search_path=pg_catalog` (objects the app user
creates can never run as superuser there), `lock_timeout=3s` (retried on the next check while the old server
still holds locks) and terse error logging (the password is never logged). Later checks are a single catalog
query. `restore.sh` creates the new database `OWNER viaucloudy_app` and runs `pg_restore` as that user, so a
crafted archive (e.g. a materialized view whose `REFRESH` calls `COPY ... TO PROGRAM`) fails instead of running
commands in the db container; it refuses to restore while the user does not exist yet (containers created from
older files). `backup.sh` still dumps as the superuser (read only) and writes `SHA256SUMS`, which `restore.sh`
verifies; it warns when a backup comes from outside `BACKUP_PATH`.

**Hardening (compose)**: `cap_drop: [ALL]` everywhere, with only `db: CHOWN DAC_READ_SEARCH FOWNER SETGID SETUID`
(postgres entrypoint chown + gosu), `server: CHOWN DAC_READ_SEARCH KILL SETGID SETUID` (see entrypoint),
`caddy: NET_BIND_SERVICE` (root in the container, read-only root filesystem + tmpfs `/tmp`, writes only to its
`/data` and `/config` mounts); `no-new-privileges` on every service; web runs as 1000:1000; no Docker socket,
no host networking, no privileged mode; media mounted `:ro`; database on an `internal` network, not published.
Logs: json-file, 5 x 10 MB per container. Restart policy `unless-stopped`.

**Scripts vs. compose project names**: NAS app managers run the stack under their own project name (TrueNAS
`ix-<app>`, Portainer / Dockge the stack name, Synology the project name), often from their own copy of the files.
`backup.sh`, `restore.sh` and `update.sh` therefore find the database container by what it mounts
(`DATA_PATH/postgres`, symlinks resolved) and refuse with an explanation when it belongs to another project than
theirs (`--project NAME`, else what `docker compose config` resolves: `COMPOSE_PROJECT_NAME` from `.env` or the
environment, else `name: viaucloudy`). Without that check `compose up -d db` would start a second PostgreSQL on the
same files. They act on containers by id (`docker exec`, `docker stop` / `docker start`), so a stack created by a
NAS app manager is backed up and restored as it is; a fresh database container is only created when none exists.
`update.sh` also refuses to recreate containers whose `com.docker.compose.project.working_dir` is another folder
(update those in the NAS app), and updates the services enabled here plus those running now (naming a service on
the command line enables its profile, so a cloudflared started via `docker-compose.tunnel.yml` is updated too).
`install.sh` refuses to start (warns with `--no-start`) when the data folder already belongs to another project.

## Smoke test (reviewer)

```bash
# 0. lint + compose matrix (all 128 add-on combinations x tunnel profile)
shellcheck -x deploy/scripts/*.sh deploy/db/healthcheck.sh deploy/docker/server/entrypoint.sh deploy/docker/smoke-stack.sh
cd deploy && sed -e 's/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=x1/' -e 's|^MEDIA_PATH=$|MEDIA_PATH=/srv|' \
  -e 's|^PUBLIC_URL=$|PUBLIC_URL=http://h:8080|' .env.example > /tmp/vc.env
for m in $(seq 0 127); do f=(-f docker-compose.yml); i=0; for o in vaapi nvidia tmpfs https build tunnel nas-proxy; do
  (( m >> i & 1 )) && f+=(-f docker-compose.$o.yml); i=$((i+1)); done
  for p in "" tunnel; do COMPOSE_PROFILES=$p docker compose --env-file /tmp/vc.env "${f[@]}" config -q || echo "FAIL $m $p"; done
done
docker compose --env-file /tmp/vc.env -f docker-compose.yml -f docker-compose.tunnel.yml config --services  # lists cloudflared
cd ..

# 1. build both images, tagged :local ($P = the proxy hooks from "Behind a proxy", or leave it empty)
docker buildx build $P --build-arg APT_HTTPS=true -f deploy/docker/server.Dockerfile -t viaucloudy-server:local --load .
docker buildx build $P -f deploy/docker/web.Dockerfile -t viaucloudy-web:local --load .

# 2. the whole stack, end to end (about a minute; prints every check, cleans up after itself)
sudo PORT=18080 deploy/docker/smoke-stack.sh
#    other image tags: SERVER_IMAGE=... WEB_IMAGE=... ; keep it running for poking around: KEEP=1
```

`smoke-stack.sh` installs with `install.sh --no-start` into a temporary folder (PUID 1234 / PGID 2345,
`TZ=Europe/Amsterdam`), points the stack at the given images with a small compose override (plus the nas-proxy
add-on, `NAS_PROXY_PORT=0` = any free loopback port), generates a 20 s
H.264/AAC test movie with the server image's ffmpeg, and checks through Caddy: health, `setupRequired`, web root and
security headers (no HSTS on plain HTTP even with a forged `X-Forwarded-Proto`), owner registration, library
creation + scan + catalog lookup, a forced HLS transcode (master, variant, first `.ts` segment), direct play with
`Range: bytes=1000-1999` (206, bytes equal to the file, not compressed), 12 sign-in attempts with forged
`X-Forwarded-For` (must hit 429), the tunnel entrance from a container on the stack network (client address = the
right-most `X-Forwarded-For` entry, HSTS), 8090 not reachable from the host, only Caddy publishing ports and 8091 only
on `127.0.0.1`, the nas-proxy entrance (`X-Forwarded-For: 6.6.6.6, 203.0.113.9` → 203.0.113.9, and a LAN address
`192.168.1.20` on the right is not skipped either), the node process uid / `CapEff` 0 / `NoNewPrivs`, `secret.key`
mode 600 owned by PUID, `/media` read-only, no error lines in the server log, the database users (`DATABASE_URL`
names `viaucloudy_app`; over the backend network it is no superuser, `COPY ... TO PROGRAM` is refused with
`pg_execute_server_program`, the superuser's `POSTGRES_PASSWORD` login fails, `viaucloudy_app` owns the database
and every table; then the install is turned back into the pre-`viaucloudy_app` layout - everything owned by the
superuser, which has the password again - and the db healthcheck must move it over again, after which the owner
signs in), graceful `docker compose stop` (< 15 s), restart and down/up persistence, `backup.sh` (with
`SHA256SUMS`) + `restore.sh --yes latest` (tables owned by `viaucloudy_app` afterwards), a damaged copy of the
backup (refused before anything is stopped), a crafted "backup" from outside `BACKUP_PATH` whose dump refreshes a
materialized view that runs `COPY ... TO PROGRAM 'touch ...'` (warning, restore fails with
`pg_execute_server_program`, the file is not created in the db container; the good backup is restored again),
the second-database guard (the same install started from a copy of the files in
another folder under the project `<PROJECT>-nasui`, as TrueNAS / Portainer do: `backup.sh`, `restore.sh`,
`update.sh` and a re-run of `install.sh` must refuse without creating a container, `backup.sh --project` and
`COMPOSE_PROJECT_NAME` in `.env` must work - also with that database stopped, which is started for the dump and
stopped again - and `update.sh --project` must refuse to recreate containers of the other folder), and finally
`docker compose down -v`.

`update.sh` needs a registry: push the images to a throw-away `registry:2` on `localhost:15000`, add an override
with `image: localhost:15000/viaucloudy-server:${VIAUCLOUDY_VERSION}` (same for web) to `COMPOSE_FILE`, push a
rebuilt server image under the same tag and run `scripts/update.sh` (backup, pull, recreate, healthy, prune).

With hardware available also check: `docker compose exec server vainfo --display drm --device
/dev/dri/renderD128` (vaapi add-on) and `docker compose exec server nvidia-smi` (nvidia add-on), and play a title
with HW_ACCEL set. The entrypoint log line `starting as uid ..., groups ...` must include the render group.

## Notes and caveats

- Switching an existing install to the tmpfs add-on needs `docker compose up -d --renew-anon-volumes` once:
  compose keeps the previous container's mount at the same target when it recreates the container.
- The server logs every request at `info`, so the 30 s healthcheck adds two log lines per probe (rotated by the
  json-file limits in compose: 5 x 10 MB per container).
- Optional server variables are passed as bare names (`- TMDB_API_KEY`): compose omits them when they are not in
  `.env`. A line like `HW_ACCEL=` (set, but empty) does reach the container as an empty string; the entrypoint
  unsets such variables before starting the server.
- `PGPASSWORD` carries the database password (pg falls back to it when `DATABASE_URL` has none), so any
  characters `.env` can hold work without URL-encoding.
