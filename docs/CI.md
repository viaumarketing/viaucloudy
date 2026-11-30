# CI/CD

Everything runs on GitHub Actions. The files live in `.github/`:

| Workflow | Runs on | What it does |
|---|---|---|
| **CI** (`workflows/ci.yml`) | every pull request, every push to `main` | typecheck, tests, production builds, NAS deployment files |
| **Docker images** (`workflows/docker.yml`) | every pull request, every push to `main`, releases | builds the server and web images for amd64 + arm64, smoke-tests them, pushes to GHCR (not for PRs) |
| **Release** (`workflows/release.yml`) | pushing a `v*` tag; manual run for app builds | publishes versioned images, the NAS download bundle and the GitHub release; optional EAS builds of the mobile/TV apps |
| **Dependabot** (`dependabot.yml`) | Mondays 05:00 UTC | grouped dependency update PRs |

No secrets are needed for CI, images or releases: the workflows use the built-in `GITHUB_TOKEN` and ask for
the smallest permissions they need (read-only everywhere, `packages: write` only for pushing images,
`contents: write` only for creating the release). A newer push to the same branch or PR cancels the older run.

## CI

| Job | What it checks |
|---|---|
| **Typecheck** | `pnpm -r --if-present typecheck` - every workspace package with a `typecheck` script |
| **Server tests & build** | the server's Vitest suite against a real PostgreSQL 16 service container and the real `ffmpeg`/`ffprobe` (installed with apt); then the production bundle (`tsup`) and a check that the SQL migrations in `apps/server/drizzle` match the schema (a warning here, a hard failure at release time) |
| **Package & web unit tests** | `pnpm -r --if-present --filter '!@viaucloudy/server' test` - the shared packages, the web app, and any package added later (`packages/app-core`, `apps/mobile`, ...) are picked up automatically |
| **Web build** | `next build` of `apps/web` (with the Next.js build cache) and a check that the standalone server was produced |
| **App bundles** | the JavaScript bundles of the Expo apps for Android and iOS (`expo export` of `apps/mobile`, and of `apps/tv` with `EXPO_TV=1`) and the `vite build` of the Samsung / LG app (`apps/tv-web`); the native builds run on EAS ([APPS.md](APPS.md)) |
| **Deploy files** | what NAS owners run: `shellcheck` of the helper, db healthcheck, entrypoint and CI scripts; `docker compose config` for all 128 add-on combinations (with and without the tunnel profile); that `caddy:8091` (entrance for a reverse proxy on the NAS) is published only by the nas-proxy add-on and only on `127.0.0.1`; `caddy validate` of the Caddyfile (LAN and own-domain setups); a test run of the release bundle script and a check of every Markdown link in the unpacked bundle (`.github/scripts/check-bundle-links.py`: relative links must stay inside the flattened bundle, links to the rest of the repository must be absolute GitHub URLs, `#headings` must exist) |

All jobs share `.github/actions/setup-workspace`: pnpm from the `packageManager` field of `package.json`,
Node.js from `.nvmrc` with the pnpm store cached, then `pnpm install --frozen-lockfile` (fails if
`pnpm-lock.yaml` is out of date - run `pnpm install` and commit the lockfile).

Reproduce locally (needs PostgreSQL 16 and ffmpeg, see [DEVELOPMENT.md](DEVELOPMENT.md)):

```bash
pnpm install --frozen-lockfile
pnpm -r --if-present typecheck
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm --filter @viaucloudy/server test
pnpm -r --if-present --filter '!@viaucloudy/server' test
pnpm --filter @viaucloudy/web build
pnpm --filter @viaucloudy/mobile export:android && pnpm --filter @viaucloudy/tv export:android
pnpm --filter @viaucloudy/tv-web build
.github/scripts/check-migrations.sh warn     # leaves any generated migration in apps/server/drizzle
shellcheck -x deploy/scripts/*.sh deploy/db/healthcheck.sh deploy/docker/server/entrypoint.sh deploy/docker/smoke-stack.sh .github/scripts/*.sh
.github/scripts/build-deploy-bundle.sh 0.0.0-test /tmp/bundle
mkdir -p /tmp/bundle/x && tar xzf /tmp/bundle/viaucloudy-0.0.0-test.tar.gz -C /tmp/bundle/x
python3 .github/scripts/check-bundle-links.py /tmp/bundle/x/viaucloudy-0.0.0-test .
```

The compose and Caddyfile checks of **Deploy files** are plain shell in `workflows/ci.yml`; the same compose loop
is in `deploy/docker/README-dev.md` ("Smoke test"). [actionlint](https://github.com/rhysd/actionlint) checks the
workflow files themselves (`actionlint` in the repository root).

## Docker images

| Image | Dockerfile |
|---|---|
| `ghcr.io/viaumarketing/viaucloudy-server` | `deploy/docker/server.Dockerfile` |
| `ghcr.io/viaumarketing/viaucloudy-web` | `deploy/docker/web.Dockerfile` |

Both are built from the repository root for `linux/amd64` and `linux/arm64` (arm64 is emulated with QEMU, so
these jobs take longer than CI). Each build first makes a native amd64 image and runs
`.github/scripts/smoke-test.sh` on it:

- **server** - starts it next to PostgreSQL 16 with only `DATABASE_URL` and `PUBLIC_URL` set, waits until
  `GET /api/v1/health` reports `"status":"ok"` (so the migrations ran) with the expected version, and checks
  that `ffmpeg`/`ffprobe` work inside the image and `/api/docs/json` answers. Like the NAS stack, the server
  connects as `viaucloudy_app`, a database owner without superuser rights created by `deploy/db/healthcheck.sh`,
  so a migration that only a superuser could run fails here and not on a NAS;
- **web** - starts it, waits for `GET /` and downloads one `/_next/static` file (catches a standalone build that
  is missing its static assets);
- **both** - wait until the image's own Docker `HEALTHCHECK` reports `healthy`, which is what NAS container
  apps display.

Then the multi-arch build runs (amd64 layers come from the cache) with SLSA provenance (`mode=max`) and an
SBOM attached, and is pushed unless the run is for a pull request. The build arguments are `VERSION` (`1.2.3`
for a release, `0.1.0-dev.<sha>` otherwise; the server reports it as `version` in `/api/v1/health`) and
`REVISION` (the commit). The Dockerfiles compile the JavaScript on the runner's own platform, so QEMU is only
used for the arm64 package installs and native modules.

The Dockerfiles also accept optional corporate-proxy hooks for building behind a TLS-inspecting firewall
(`HTTPS_PROXY` build arg, a `ca` build secret); see the comments at the top of each Dockerfile. CI does not use
them and nothing of them ends up in the published images.

| Tag | Pushed when | Use it for |
|---|---|---|
| `1.2.3` | release `v1.2.3` | pinning an exact version |
| `1.2`, `1` | release `v1.2.x` / `v1.x`, not for pre-releases (no `1`-style tag for `v0.*`) | patch / minor updates automatically |
| `stable` | every non-pre-release (`v1.2.3`, not `v1.3.0-rc.1`) | "newest release" on a NAS; with an exact version, what `deploy/README.md` recommends to owners with paying customers |
| `latest` | every push to `main` | the newest code (may be unreleased); the default in `deploy/.env.example`, because it matches the files `install.sh` downloads from `main` and exists before the first release |
| `sha-1a2b3c4` | every push | a specific commit |

Pull-request builds are never pushed. Running the workflow by hand (Actions → Docker images → Run workflow)
on another branch publishes only a `sha-…` test tag. Forks publish to `ghcr.io/<their-user>/...`.

Inspect what was published:

```bash
docker buildx imagetools inspect ghcr.io/viaumarketing/viaucloudy-server:1.2.3
docker buildx imagetools inspect ghcr.io/viaumarketing/viaucloudy-server:1.2.3 --format '{{json .Provenance}}'
docker buildx imagetools inspect ghcr.io/viaumarketing/viaucloudy-server:1.2.3 --format '{{json .SBOM}}'
```

## Releases

1. Make sure `main` is green and the migrations are current:
   `pnpm --filter @viaucloudy/server db:generate`, commit whatever it creates.
2. Tag and push (semantic versions only; a `-` makes it a pre-release):

   ```bash
   git tag -a v1.2.3 -m "ViauCloudy 1.2.3"
   git push origin v1.2.3
   ```

3. The **Release** workflow then:
   - **verify** - checks the tag format and fails if the schema has changes without a migration;
   - **images** - runs the Docker workflow above for the tag (`1.2.3`, `1.2`, `1`, `stable`);
   - **bundle** - runs `.github/scripts/build-deploy-bundle.sh`: the git-tracked files of `deploy/` (compose
     file and add-ons, `.env.example`, `caddy/`, helper scripts, guides) in a single `viaucloudy-1.2.3/` folder,
     as `.zip` and `.tar.gz`, plus `SHA256SUMS.txt`. Left out: `deploy/docker/` (image build files) and
     `docker-compose.build.yml` (building from source needs a git checkout); a local `.env` or `data/` can never
     end up in it. `VIAUCLOUDY_VERSION=` in `.env.example` is set to the release, so the download runs exactly
     that version. Try it locally with `.github/scripts/build-deploy-bundle.sh 0.0.0-test /tmp/bundle`;
   - **publish** - only after the images are on GHCR, creates the GitHub release: install/update instructions,
     image names, GitHub's generated list of merged PRs, and the downloads.

The release page (with the download bundle) appears only after both images are pushed, but the images are
pushed before the bundle and the release page are done. If **verify** fails, nothing is published. If a later
step fails, `1.2.3`, `1.2`, `1` and `stable` may already point at the new images. Re-run the failed jobs from
the Actions tab when the cause was temporary. Otherwise fix the problem, delete the tag
(`git push --delete origin v1.2.3 && git tag -d v1.2.3`) and tag the fixed commit again; the image tags are
simply overwritten.

What NAS owners do: new installs follow `deploy/README.md` (the installer, or the release zip from **Assets**
for exactly that version). Existing installs run `scripts/update.sh` (backup, pull, recreate), or follow their
NAS guide when the NAS's container app owns the containers. The release notes say both.

## Mobile and TV app builds (EAS)

Release → **Run workflow** (Actions tab → Release → Run workflow) queues builds on Expo Application Services.
It does nothing until both exist:

- an **`EXPO_TOKEN`** repository secret: create a token at expo.dev → Account settings → Access tokens, then in
  GitHub: Settings → Secrets and variables → Actions → New repository secret;
- an `eas.json` in `apps/mobile` and/or `apps/tv` (the apps are added later).

Choose the app (`mobile`, `tv` or `all`), platform and the build profile from `eas.json`. Builds are queued with
`--no-wait`; follow them on expo.dev. Signing keys and store credentials are managed on EAS, never in GitHub.

## Dependabot

Every Monday Dependabot opens grouped PRs (each one runs CI and the image builds):

- **npm** (the whole pnpm workspace): one PR each for Next.js, Fastify, Drizzle, Vitest and Tailwind; one for the
  remaining runtime minor/patch updates; one for tooling minor/patch updates; other major updates one PR each.
  New versions are only proposed after 3 days (majors 7) as protection against compromised releases.
  React/React DOM (pinned for Expo via `overrides`), Expo/React Native minor and major versions (follow the Expo
  SDK) and `@types/node` majors (follow `.nvmrc`) are ignored on purpose.
- **GitHub Actions**: one PR for all action updates.
- **Docker Compose**: one PR for the image tags in `deploy/docker-compose*.yml` (Caddy etc.).
  **PostgreSQL major versions are never proposed**: a new major cannot open an existing database without a
  dump/restore, so that upgrade must be planned and documented by hand. Tags written as variables
  (`${CLOUDFLARED_VERSION:-latest}`, our own images) are not touched.
- **Dockerfiles**: Dependabot only changes literal tags. The Dockerfiles take their base images from the
  `NODE_VERSION` / `UBUNTU_VERSION` build arguments, so today it proposes nothing for them: bump those defaults
  by hand (Node.js major together with `.nvmrc` and `engines` in `package.json`). The entry stays in
  `dependabot.yml` for any literal tag added later (Node.js majors ignored).

## One-time repository setup

0. **Before the first run** (organisation settings, only if your organisation restricts them):
   - Organisation → **Settings → Actions → General → Policies**: allow the third-party actions used here
     (`docker/*`, `pnpm/action-setup`, `softprops/action-gh-release`, `expo/expo-github-action`), or allow all
     actions. A blocked action fails the workflow before any step runs.
   - Organisation → **Settings → Packages → Package creation**: allow **Public** packages, otherwise step 1 is
     not possible.
1. **Make the images public** after the first push to `main` (otherwise NAS users need to log in to GHCR):
   GitHub → the organisation → **Packages** → `viaucloudy-server` → **Package settings** → **Change
   visibility** → Public. Repeat for `viaucloudy-web`. Under **Manage Actions access** the repository should
   have the **Write** role (it gets it automatically when its workflow created the package).
2. **Protect `main`**: Settings → Rules → Rulesets → New branch ruleset → target the default branch → *Require
   status checks to pass* and add `Typecheck`, `Server tests & build`, `Package & web unit tests`, `Web build`,
   `Deploy files`, `server image` and `web image`.
3. **Protect release tags** (optional): a tag ruleset for `v*` that only maintainers may create.
4. Settings → Code security: enable **Dependabot alerts** and **security updates** (version updates are
   configured by `dependabot.yml`).
