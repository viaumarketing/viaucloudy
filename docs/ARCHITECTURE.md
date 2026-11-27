# ViauCloudy architecture

ViauCloudy is a self-hosted, subscription-based streaming platform: a media server that runs in Docker on a
NAS, a public storefront that sells subscription packages, and viewer apps for web, phones, tablets and smart
TVs. Metadata and artwork come from TMDB and TheTVDB.

```
                    Internet (customers)                       Your NAS (Docker)
 ┌─────────────┐                                ┌──────────────────────────────────────────────────┐
 │ Web browser │──┐                             │  caddy (reverse proxy, :8080 / TLS)               │
 │ iOS/Android │  │   https://watch.example.com │   ├── /api/*  ─────────► server (Fastify, :4000)   │
 │ Apple TV    │  ├──────(Cloudflare Tunnel ────┼──►│                       ├─ ffmpeg (HLS transcode)│
 │ Android TV  │  │     or port-forward)        │   │                       ├─ pg-boss jobs (scans)  │
 │ Tizen/webOS │──┘                             │   │                       └─ /media (read-only)    │
 └─────────────┘                                │   └── /*      ─────────► web (Next.js, :3000)     │
        ▲                                       │                        storefront + player + admin│
        │ Stripe Checkout / Billing Portal      │  postgres (:5432)   volumes: /config /transcode    │
        └──────── Stripe webhooks ──────────────┼──► /api/v1/billing/webhook                         │
                                                └──────────────────────────────────────────────────┘
                     TMDB API / TVDB API ◄────── metadata + artwork (cached locally on the NAS)
```

## Monorepo layout

| Path | What | Tech |
|---|---|---|
| `apps/server` | Media server + API | Node 22, Fastify 5, Drizzle ORM, PostgreSQL 16, pg-boss, ffmpeg, sharp, Stripe |
| `apps/web` | Storefront (marketing, pricing, checkout, account), web player app, admin dashboard | Next.js (App Router), React 19, Tailwind CSS 4, TanStack Query, hls.js |
| `apps/mobile` | iOS / iPadOS / Android phone & tablet app (planned) | Expo (React Native), Expo Router, expo-video |
| `apps/tv` | Android TV, Fire TV, Apple TV app (planned) | Expo + react-native-tvos (D-pad focus engine) |
| `apps/tv-web` | Samsung Tizen & LG webOS app (planned) | Vite + React, spatial navigation, hls.js / native HLS |
| `packages/contracts` | zod schemas + TS types for every API payload | zod 4 |
| `packages/api-client` | Typed fetch client used by every app | fetch, works in browser / RN / TV |
| `packages/app-core` | Shared React hooks (TanStack Query) + auth/session state for all React apps | React, TanStack Query |
| `packages/design-tokens` | Brand colors, type, spacing, motion | TS + CSS variables |
| `deploy/` | docker-compose, Dockerfiles, Caddy, NAS guides (Synology, QNAP, Unraid, TrueNAS) | Docker |

Workspace packages ship TypeScript source (`exports` → `src/index.ts`); consumers compile them
(Next `transpilePackages`, Metro, Vite, tsup for the server bundle).

## Server design

- `src/app.ts` builds the Fastify app: zod type provider (request/response validation + OpenAPI at
  `/api/docs`), error plugin (uniform `{ error: { code, message } }`), auth plugin (JWT bearer →
  `request.auth`, hooks `app.authenticate`, `requireProfile`, `requireEntitlement`, `requireAdmin`), and the
  domain modules mounted under `/api/v1`.
- **Modules** (`src/modules/<name>`) own their routes, services, jobs and tests. Cross-module calls go through
  the interfaces in `src/services/types.ts` exposed on `app.services` (`metadata`, `library`, `playback`) and
  the core services (`settings`, `entitlements`, `jobs`, `mailer`, `audit`, `tokens`).
- **Database**: Drizzle schema in `src/db/schema/*.ts` (auth, billing, media, activity, system). SQL
  migrations in `apps/server/drizzle` run automatically at startup. Tests push the schema into a throw-away
  database per run.
- **Jobs**: pg-boss (Postgres-backed, no Redis on the NAS) behind the `JobQueue` interface; tests use the
  inline queue.
- **Settings**: runtime-editable settings (API keys, Stripe keys, transcoding) in the `settings` table via
  `SettingsService`, env vars override. Secrets are never returned by the API.
- **Entitlements**: `EntitlementService.getForUser()` turns the user's subscription + plan into limits
  (streams, profiles, quality, libraries). Owners/admins are always entitled on their own server.

### Streaming pipeline

1. Client calls `POST /playback/start` with its codec/container capabilities.
2. Server picks the best media file and decides: **direct play** (container + codecs + resolution supported,
   within plan quality cap) → raw file with HTTP Range; **direct stream** (codecs fine, container not) → HLS
   remux; otherwise **transcode** → HLS with H.264/AAC (hardware accelerated via VAAPI / QSV / NVENC when
   configured; optionally HEVC on the hardware encoder for clients that decode it, in fMP4 segments for Apple
   players and browsers), scaled down to the plan's `maxQuality`.
3. HLS playlists list every segment up front (VOD style) so players can seek anywhere; when a requested segment
   is not ready the transcoder restarts at that segment (`-ss` + `-start_number`).
4. Client sends heartbeats every 10s → resume position, stream-slot accounting, admin "now playing".
5. Media URLs carry a short-lived **stream token** (`?token=`) because native players can't always add headers.

## Clients

All React clients share `@viaucloudy/api-client` and `@viaucloudy/app-core` (query hooks + session store).
UX follows the familiar subscription-streaming patterns — profile picker, billboard hero, horizontal rows,
Top 10, Continue Watching, My List, details with episodes, autoplay next episode, skip intro — with an
original ViauCloudy visual identity (`packages/design-tokens`).

- **Web**: one Next.js app with three areas: `(marketing)` storefront/pricing/checkout/account,
  `(watch)` the streaming app, `admin` the dashboard. API calls go same-origin to `/api/v1` (Caddy routes
  them to the server; in dev Next rewrites proxy them). Pages render on the client behind `<Guard>` (signed in,
  plan + profile, or staff) in the route-group layouts; there is no `proxy.ts`, because the session (access
  token in memory, refresh token in an httpOnly cookie scoped to `/api/v1/auth`) only exists in the browser.
- **Mobile/tablet**: reader-app model — sign in and watch; subscriptions are purchased on the website (avoids
  in-app purchase requirements). Adaptive layouts for tablets.
- **TV**: sign-in by code (`/activate`), D-pad focus navigation, 10-foot UI.

## Security notes

- Passwords: argon2id. Refresh tokens: random, hashed at rest, rotated, reuse detection.
- Rate limits on login/register/forgot/device-code.
- File-system access is confined to `MEDIA_ROOTS` (library paths, folder browser, streaming by DB id only).
- Stripe webhooks verified with the signing secret; idempotent processing.
- Admin actions are audit-logged.
