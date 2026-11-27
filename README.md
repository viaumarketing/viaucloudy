# ViauCloudy

**Your own subscription streaming service.** ViauCloudy is a complete Netflix / Prime Video–style platform
that you host yourself:

- **Media server** — runs in Docker on your NAS, scans your movie & TV folders, pulls metadata and artwork from
  **TMDB** and **TheTVDB**, and streams to any device (direct play or on-the-fly HLS transcoding with
  hardware acceleration).
- **Storefront** — a public website where customers pick a package (e.g. Basic / Standard / Premium), pay with
  **Stripe**, and manage their subscription, profiles and devices.
- **Apps** — web player, **iOS / iPadOS / Android** phone & tablet apps, and **Android TV / Fire TV / Apple TV**
  and **Samsung Tizen / LG webOS** smart-TV apps.
- **Admin dashboard** — libraries, metadata fixes, users, plans & pricing, live streams, settings.

## Features

| Viewer experience | Business & operations |
|---|---|
| "Who's watching?" profiles (kids profiles, maturity ratings, PIN locks) | Sellable packages: price, screens, profiles, max quality (480p → 4K), downloads, library access |
| Billboard hero with trailer, Netflix-style rows, Top 10, Continue Watching, My List | Stripe Checkout, Billing Portal, trials, proration, webhooks |
| Title pages with cast, seasons & episodes, "More like this" | Free / manual (comp) subscriptions for family & friends |
| Search with typo tolerance | Simultaneous-stream limits per plan, device management |
| Player: resume, audio & subtitle tracks, skip intro, autoplay next episode | TV sign-in with a code (`/activate`) |
| Thumbs up/down ratings, viewing history | Admin dashboard, audit log, OpenAPI docs at `/api/docs` |

## Repository layout

```
apps/server        Media server + REST API (Node 22, Fastify, PostgreSQL, ffmpeg)
apps/web           Storefront + web player + admin dashboard (Next.js)
apps/mobile        iOS / Android phone & tablet app (Expo / React Native)          — planned
apps/tv            Android TV / Fire TV / Apple TV app (Expo + react-native-tvos)  — planned
apps/tv-web        Samsung Tizen / LG webOS app (Vite + React)                     — planned
packages/*         Shared contracts, API client, React hooks (app-core), design tokens
deploy/            Docker Compose stack, Caddy, NAS installation guides
docs/              Architecture, API contract, development, demo & media naming guides
```

## Project status

- **Media server and API**: complete (every endpoint in [docs/API.md](docs/API.md), with tests).
- **Shared client layer** (`packages/contracts`, `api-client`, `app-core`, `design-tokens`): complete — session,
  query hooks for every endpoint, playback controller, device capabilities.
- **Web app**: the foundation is in place — brand, UI kit, sign-in / sign-up / password reset / first-run setup,
  "Who's watching?" with PIN-locked and Kids profiles, route guards and the storefront, streaming-app and admin
  shells. The catalog pages, the player, the plan picker / checkout, the account pages and the admin dashboard
  pages are placeholders that name the API they will use.
- **Phone, tablet and TV apps**: not started.

Until the admin dashboard is built, the server is configured through its API (`/api/docs`) or environment
variables; the NAS guides in `deploy/` already describe the finished dashboard.

## Quick start (NAS / Docker)

See **[deploy/README.md](deploy/README.md)** for step-by-step guides (Synology, QNAP, Unraid, TrueNAS,
generic Docker), remote access with Cloudflare Tunnel, and hardware transcoding.

## Development

See **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** and **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
The full API contract is in **[docs/API.md](docs/API.md)**.

To try it locally with a fictional demo catalog and ready-made accounts, run `pnpm install && pnpm stack up`
(PostgreSQL and ffmpeg required) — see **[docs/DEMO.md](docs/DEMO.md)**.

## Before you sell subscriptions

- **Content rights.** Selling access to movies and TV shows requires distribution/streaming licences for that
  content in every territory you sell to. ViauCloudy is software; you are responsible for the content you serve.
- **Metadata licences.** TMDB's free API is for non-commercial use — a commercial product needs a commercial
  agreement with TMDB. TheTVDB requires a paid/licensed API key for commercial use. Both require attribution
  (shown in the apps' About screens).
- **App stores.** The mobile/TV apps follow the "reader app" model (customers subscribe on your website, then
  sign in). Review Apple's and Google's current guidelines before submitting.
