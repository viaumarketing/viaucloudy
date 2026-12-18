# Demo data and local dev stacks

Vyntrix ships with a fictional demo catalog and a script that runs a complete local stack (database, media
server, web app) filled with that catalog. Use it to demo the product, develop clients against realistic data,
or run end-to-end checks. Several stacks can run side by side, each with its own database, ports and state.

Everything in the demo is original and fictional: titles, synopses, cast and crew names, artwork and the sample
videos are generated for Vyntrix. Nothing is fetched from TMDB or TheTVDB.

## Quick start

```bash
pnpm install
pnpm stack up            # same as: scripts/dev-stack.sh up
```

The first run generates the sample media (about 55 MB, two to three minutes) into `/tmp/vyntrix-demo-media`.
Later runs reuse it. When the stack is up you get:

| | URL |
|---|---|
| Web app (website, player, admin) | http://localhost:3000 |
| API | http://localhost:4000/api/v1 (OpenAPI docs at http://localhost:4000/api/docs) |

Check it end to end with `pnpm stack check` and stop it with `pnpm stack down`. The stack listens on
`127.0.0.1` only; to try it from a phone, tablet or TV on your network start it with `HOST=0.0.0.0` (everyone who
can reach your machine can then sign in with the public demo passwords below).

Requirements: Node 22+, ffmpeg/ffprobe, and PostgreSQL on `localhost:5432`
(user/password `postgres`/`postgres`). If no Postgres answers there and Docker is installed, the script starts a
`postgres:16-alpine` container named `vyntrix-postgres`.

## Accounts

Every account uses the password **`vyntrix-demo`**.

| Email | Access level | Profiles | Use it for |
|---|---|---|---|
| `owner@vyntrix.test` | owner (always has access) | Avery | Admin dashboard, libraries, users, access levels, invite links |
| `single@vyntrix.test` | One screen (720p, 1 screen, 2 profiles) | Basil | Quality cap 720p, single stream limit |
| `friend@vyntrix.test` | Friends (1080p, 2 screens) | Stella (subtitles: English) | A typical friend |
| `full@vyntrix.test` | Family (4K, 4 screens) | Paz | 4K direct play |
| `lapsed@vyntrix.test` | none (its Friends access has ended) | Leo | "Waiting for access", `subscription_required` |
| `family@vyntrix.test` | Family | Marco, Elena (PIN **1234**), Teo (13+), Kids | Profile picker, PIN lock, Kids mode |

An admin gave each account its access level, as you would in **Admin → Users**. **Family** and **Friends** are the
levels every new server starts with; the seed adds **One screen**.

## In the web app

At http://localhost:3000:

- **Website.** The landing page, sign-up, help, about and legal pages. Sign-ups are closed (the default), so people
  join with an invite link: as `owner@`, make one in **Admin → Invites** and open it in a private window
  (`/invite/<code>`) to sign up with it. **Admin → Users → the person → Give access** gives an existing account a
  level, and **Admin → Settings → General → Anyone can sign up** opens sign-ups.
- **Accounts.** Sign in (`/login`), create an account, reset a password (the reset link is logged by the server when
  no SMTP server is configured). `/account` shows "Your access", account details, profiles and devices.
- **Who's watching?** (`/profiles`): on `family@`, Elena asks for PIN **1234** and Kids opens the Kids home
  (`/kids`); "Manage profiles" adds, edits and deletes profiles within the access level's limit.
- **Watching.** Home rows (Continue Watching, Top 10, My List, genres, "Because you watched …"), Shows, Movies,
  New & Popular, genre pages, My List, search, title pages with seasons and episodes, person pages, and the player
  (`/watch/{titleId}`): resume, audio / subtitle / quality menus, skip intro, next episode. `single@` is capped at
  720p and one screen at a time; `full@` plays the 4K clip.
- **TV sign-in.** `/activate` approves the code a TV app shows (`POST /api/v1/auth/device-code` creates one if you
  have no TV at hand).
- **Route guards.** `lapsed@` lands on `/no-access` ("Waiting for access", with **Check again** and a field to paste
  an invite link); signed out, `/browse`, `/watch/…` and `/admin` ask you to sign in and continue there afterwards;
  a Kids profile is kept on `/kids`.
- **Admin dashboard** at `/admin` as `owner@` (also from the profile menu): libraries and scans, titles and Fix
  match, collections, users, invite links, access levels, now playing, jobs, settings and the audit log.

The phone, tablet and TV apps connect to the same stack; see [APPS.md](APPS.md) (use `HOST=0.0.0.0` so devices on
your network can reach it).

## What the demo catalog contains

**16 movies** and **5 shows** (2 seasons × 3 episodes each, plus one announced episode), in two libraries:
`Movies` and `Shows`. The clips are 20 to 45 seconds long. Each shows its title, episode, a running timecode and
a caption such as `1280×720 · H.264 · AAC · MP4`, so you can see which file is playing and whether seeking worked.
Episodes show "Opening titles" and "End credits" banners that match their skip-intro and skip-credits markers.

| Title | Year | Rating | File | Exercises |
|---|---|---|---|---|
| Lanternfall | 2021 | PG | MP4 H.264/AAC **1080p** + `.en.srt` | direct play, sidecar subtitles |
| The Salt Flat Signal | 2019 | PG-13 | MKV H.264, embedded subs eng + spa | remux to HLS, embedded subtitles |
| Paper Comets | 2022 | G | MP4 | kids title |
| Copperline | 2016 | PG-13 | MP4 | |
| Quiet Frequency | 2020 | R | MKV **HEVC** | transcode on browsers without HEVC |
| Sunday Kites | 2017 | PG | MP4 + `.en.srt`, `.es.srt`, `.en.sdh.srt` | several sidecars, SDH flag |
| Northbound Static | 2024 | PG-13 | MKV, **audio eng + fra**, embedded eng subs | audio track switching |
| A Recipe for Rain | 2015 | PG | MP4 960×540 | |
| Velvet Undertow | 2022 | R | MP4 | adult title (hidden from Kids) |
| The Cartographer’s Daughter | 2014 | PG | MP4 + `.en.srt`, `.fr.srt` | |
| Hollow Moon | 2025 | R | MP4 (test pattern) | newest arrival |
| Pocket Dragons | 2020 | G | MP4 | kids title |
| Summit of Echoes | 2023 | PG | MP4 **2160p** (20 s) | 4K on the Family level, downscaled for the others |
| Ironwood Parade | 2012 | PG-13 | MKV with **AC-3** audio | audio transcode on browsers |
| Meridian Drift | 2023 | PG-13 | MP4 | |
| The Moonlit Greenhouse | 2018 | PG | MP4 | |

| Show | Rating | Files | Notes |
|---|---|---|---|
| The Lighthouse Accord | TV-14 | MKV + embedded eng subs | returning series; **S2E4 airs in 3 days** ("Coming This Week"); new episodes badge |
| Nebula Couriers | TV-PG | MP4 960×540 | ended series |
| Kitsune Circuit | TV-14 | MKV, **audio jpn + eng**, eng subs | anime style, original title キツネ・サーキット |
| Puddle & Pip | TV-Y7 | MP4 960×540, 20 s | kids show |
| Crumbs & Co. | TV-14 | MP4 + `.en.sdh.srt` per episode | sitcom |

Also seeded:

- **Metadata**: titles, taglines, overviews, genres, release dates, US ratings (maturity levels for Kids
  profiles), runtimes, studios, popularity and votes, fictional cast and crew, episode names and overviews,
  skip-intro / skip-credits markers on every episode.
- **Artwork** (rendered with sharp from SVG in the brand palette): 2:3 posters, 16:9 backdrops, titled 16:9 card
  art, transparent title logos, season posters, episode stills and abstract headshots for the 40 people. It is
  stored in the server's image cache and served like provider artwork: `GET /api/v1/images/{key}?w=342`.
- **Collection**: "Weekend Watch Party", shown on the home page.
- **Activity**: watch progress and history (backdated over the last week) so Continue Watching, Top 10, "Because
  you watched …" and "New Episodes" rows have content; My List entries and thumbs ratings for most profiles.

All titles are marked `matched` and locked without provider ids, so the metadata service never looks them up.

## Several stacks side by side

Each stack is identified by `STACK_NAME` and keeps everything separate:

| | |
|---|---|
| Database | `vyntrix_<STACK_NAME>` |
| State dir | `/tmp/vyntrix-stack-<STACK_NAME>/` (`config/`, `transcode/`, `logs/`, `pids/`, `stack.env`) |
| Ports | `SERVER_PORT` (default 4000), `WEB_PORT` (default 3000) |

```bash
STACK_NAME=qa1 SERVER_PORT=4101 WEB_PORT=3101 WEB_MODE=prod scripts/dev-stack.sh up
STACK_NAME=qa2 SERVER_PORT=4102 WEB_PORT=3102 WEB_MODE=prod scripts/dev-stack.sh up
source /tmp/vyntrix-stack-qa1/stack.env   # SERVER_URL, WEB_URL, API_URL, DATABASE_URL, CONFIG_DIR …
STACK_NAME=qa1 scripts/dev-stack.sh down --purge   # stop, drop the database, delete the state and build dir
```

`down`, `status`, `seed` and `check` only need `STACK_NAME`: the other settings are remembered in `stack.env`.
To change the ports or other settings of a running stack, `down` it first (`up` refuses to re-point a running
stack). `scripts/dev-stack.sh list` shows every stack on the machine. All stacks share the read-only media cache.
The state dir is private to your user (mode 700); the script refuses a state dir that is a symlink, owned by
someone else or writable by others, because it sources `stack.env`.

**Web app and parallel stacks.** Next.js allows one `next dev` per build directory, so each dev-mode stack gets its
own: the `dev` stack uses `apps/web/.next`, every other stack `apps/web/.next-stack-<STACK_NAME>` (`down --purge`
deletes it). Several `WEB_MODE=dev` stacks can therefore run side by side. `WEB_MODE=prod` stacks
share one `next build` of `apps/web` (built on first use; `WEB_BUILD=1` forces a rebuild, which briefly affects other
running prod stacks) and each serves it through `scripts/dev-stack/web-server.mjs`, which sends `/api/*` to its own
media server at runtime. An existing build is reused as it is (`up` prints its date): pass `WEB_BUILD=1` after
changing `apps/web`. `WEB=0` runs a server-only stack.

## Commands and settings

```
scripts/dev-stack.sh up                 create the DB, seed it when empty, start server + web, print URLs
scripts/dev-stack.sh down [--purge]     stop the stack's processes (--purge: also drop its DB, state and build dir)
scripts/dev-stack.sh status             processes, health, URLs (exit code 3 when not running)
scripts/dev-stack.sh seed [--reset]     seed again; --reset wipes app data first and restarts the server
scripts/dev-stack.sh check              end-to-end API checks (below); exit code 1 when one fails
scripts/dev-stack.sh list               all stacks
```

`up` seeds an empty database, finishes a seed that was interrupted, and re-runs the (idempotent) seed when the
database is fine but the files are not: demo artwork missing from the stack's `config/images` or sample media
missing from the media dir (for example after `/tmp` was cleared while the database survived).

`check` signs in as the demo accounts and verifies, over HTTP: health, a viewer's home rows (Continue
Watching, Top 10 …), a title's detail and all its artwork, playback (the browser's choice, then HLS capped at 480p,
which transcodes) including the first bytes / segment of the stream, that the Kids profile only sees titles rated
for its maturity level, the PIN lock and the lapsed account's `subscription_required`; with a web app it also
checks the web root and `/api` through it. Outside the stack script:
`pnpm --filter @vyntrix/server demo:check --url http://localhost:4000`.

| Variable | Default | |
|---|---|---|
| `STACK_NAME` | `dev` | `a-z`, `0-9`, `_` |
| `SERVER_PORT` / `WEB_PORT` | `4000` / `3000` | |
| `WEB` | `1` | `0` = server only |
| `WEB_MODE` | `dev` | `dev` (next dev, hot reload) or `prod` (shared production build) |
| `HOST` | `127.0.0.1` | listen address; `0.0.0.0` for LAN access from phones and TVs (exposes the demo accounts) |
| `PG_URL` | `postgres://postgres:postgres@localhost:5432` | server URL without a database name |
| `DEMO_MEDIA_DIR` | `/tmp/vyntrix-demo-media` | sample media cache (added to `MEDIA_ROOTS`) |
| `MEDIA_ROOTS` | | extra media roots for your own libraries |
| `SEED` | `1` | `0` = never seed automatically |
| `SERVER_WATCH` | `0` | `1` = restart the server when its source changes |
| `LOG_LEVEL` | `info` | server log level |

The server runs with `PUBLIC_URL` set to the web URL, so links in emails and the TV activation URL point at the
web app. Logs are in `/tmp/vyntrix-stack-<name>/logs/` (`server.log`, `web.log`, `seed.log`).

## Seeding without the stack script

```bash
pnpm seed:demo                      # same as: pnpm --filter @vyntrix/server seed:demo
pnpm seed:demo --reset              # wipe app data first (runtime settings are kept)
pnpm seed:demo --media-dir DIR --config-dir DIR
```

`--reset` only wipes a database that is empty or already holds demo data (`owner@vyntrix.test` exists); add
`--force` to wipe any other database. The seed never passes TMDB/TVDB or SMTP credentials from the environment to
the app it builds.

The seed uses `DATABASE_URL` (the database is created if missing) and `CONFIG_DIR` like the server; point both at
the server you want to fill, because the artwork is written to `CONFIG_DIR/images`. The server must have the
media dir in its `MEDIA_ROOTS`. Restart a running server after `--reset`.

How it works: the seed builds the real app (`buildApp`) and goes through the public API with the typed
`@vyntrix/api-client` wherever an endpoint exists: registration of the owner, the **One screen** access level
(`POST /admin/plans`), `POST /admin/users` with an access level for each account, profiles and PINs,
`POST /admin/libraries`, a real library scan (ffprobe, naming rules, sidecar subtitles), episode markers,
collections, offline progress sync, My List and ratings. Metadata, people and artwork are written to the same
tables and image cache the metadata module uses for TMDB/TVDB data.

**Re-running** never duplicates anything: it only adds what is missing. Titles that already carry demo metadata,
existing accounts and profiles, and profiles that already have activity are left as they are, so your edits
survive; missing artwork and media files are re-created. The seed signs in as each account through the API and
deletes those device sessions again at the end. A completed seed writes a `demo.seed` entry to the audit log;
`dev-stack.sh up` re-runs a seed that was interrupted before that point. **`--reset`** truncates every
application table except `settings` (accounts, libraries, titles, activity, access levels …) and seeds from scratch.

Viewing activity is dated relative to when the seed ran (Top 10 counts the last 7 days, Continue Watching shows
the newest first). A stack seeded more than a week ago therefore has an empty Top 10 history and falls back to
popularity; `scripts/dev-stack.sh seed --reset` brings the dates back to "now".

The sample media is cached: files that exist and were made from the same recipe are reused, generation is
serialized with a lock directory so parallel stacks wait for each other, and new files appear atomically.
Delete `/tmp/vyntrix-demo-media` to regenerate everything.

## Trying it out

```bash
API=http://localhost:4000/api/v1
TOKEN=$(curl -s $API/auth/login -H 'content-type: application/json' \
  -d '{"email":"friend@vyntrix.test","password":"vyntrix-demo","device":{"name":"curl","platform":"web"}}' | jq -r .accessToken)
PROFILE=$(curl -s $API/profiles -H "authorization: Bearer $TOKEN" | jq -r '.[0].id')
TOKEN=$(curl -s $API/auth/profile -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"profileId\":\"$PROFILE\"}" | jq -r .accessToken)
curl -s "$API/catalog/home" -H "authorization: Bearer $TOKEN" | jq '.rows[] | {title, kind, items: (.items | length)}'
```

## Troubleshooting

- **`port … is already in use`**: pick other `SERVER_PORT` / `WEB_PORT` values, or stop the stack using them
  (`scripts/dev-stack.sh list`).
- **`stack '…' already has a 'next dev' server`**: a `next dev` (another start of the same stack, or a manual
  `pnpm dev:web` for the `dev` stack) already uses that stack's build directory. Stop it, or use another
  `STACK_NAME`.
- **`next dev` changes files in `apps/web`**: Next.js 16 rewrites `apps/web/next-env.d.ts` when the dev server
  starts (it imports `<build dir>/dev/types/…`; `next build`, also the `WEB_MODE=prod` build, switches it to
  `<build dir>/types/…`) and adds the build directory's type folders to `apps/web/tsconfig.json` (and writes
  `apps/web/AGENTS.md`). Next has no option against it: `next-env.d.ts` is always written for the configured build
  dir. The stack undoes it: `up` keeps a copy of both files (in the state dir) before Next starts, and `down` puts
  the copy back once Next has stopped, **when the build directory is the only difference** (it says
  `restored apps/web/…`; a file with other changes is kept as it is and named). The result is the committed
  variant for `.next`, even when other stacks rewrote the files meanwhile. A stack started by an older version of
  the script is compared with the committed files instead. `down --purge` also deletes `apps/web/.next-stack-<name>`.
  After a manual `next dev` / `next build` (e.g. with `NEXT_DIST_DIR`), restore the files yourself
  (`git show HEAD:apps/web/next-env.d.ts > apps/web/next-env.d.ts`, same for `tsconfig.json`).
- **Seed says the database is not a demo database**: it holds accounts but no `owner@vyntrix.test`. Use
  another `STACK_NAME`, or wipe it with `pnpm seed:demo --reset --force` (pointed at that database).
- **`"next start" does not work with "output: standalone"`** in `web.log` (WEB_MODE=prod): harmless. The stack
  serves the build through Next's programmatic server so that `/api` can be routed per stack at runtime.
- **Clips have no captions / the HEVC clip is H.264**: ffmpeg lacks the `drawtext` filter, a font (Inter or
  DejaVu) or `libx265`. Such clips are marked in the cache manifest; once ffmpeg has what was missing, the next
  seed (`scripts/dev-stack.sh seed`) makes them again.
