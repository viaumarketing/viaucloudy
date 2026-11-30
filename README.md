# ViauCloudy

**Your own subscription streaming service.** ViauCloudy is a complete subscription streaming platform, in the
style of the big streaming services, that you host yourself:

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
| "Who's watching?" profiles (kids profiles, maturity ratings, PIN locks) | Sellable packages: price, screens, profiles, max quality (480p → 4K), library access |
| Billboard hero, horizontal rows, Top 10, Continue Watching, My List | Stripe Checkout, Billing Portal, trials, proration, webhooks |
| Title pages with cast, seasons & episodes, "More like this" | Free / manual (comp) subscriptions for family & friends |
| Search with typo tolerance | Simultaneous-stream limits per plan, device management |
| Player: resume, audio & subtitle tracks, skip intro, autoplay next episode | TV sign-in with a code (`/activate`) |
| Ratings (not for me / like / love), "Because you watched" recommendations | Admin dashboard, audit log, OpenAPI docs at `/api/docs` |

## Repository layout

```
apps/server        Media server + REST API (Node 22, Fastify, PostgreSQL, ffmpeg)
apps/web           Storefront + web player + admin dashboard (Next.js)
apps/mobile        iOS / Android phone & tablet app (Expo / React Native)
apps/tv            Android TV / Fire TV / Apple TV app (Expo + react-native-tvos)
apps/tv-web        Samsung Tizen / LG webOS app (Vite + React)
packages/*         Shared contracts, API client, React hooks (app-core), design tokens
deploy/            Docker Compose stack, Caddy, NAS installation guides
docs/              Status, architecture, API contract, development, apps, demo & media naming guides
```

## Project status

Every part is built: media server, NAS deployment, storefront with Stripe billing, web app and admin dashboard,
phone / tablet app and the TV apps. All type checks and more than 2,100 automated tests pass, the production
builds and the Docker install smoke test succeed, and a security review found 19 issues, all fixed.

Not verified yet: the apps on real phones, tablets and TVs and in the stores, payments with a real Stripe account,
TMDB / TheTVDB with real keys, GPU transcoding, arm64 hardware and real NAS container apps. Offline downloads and
casting are not included.

Details, part by part, and what you must provide before selling: **[docs/STATUS.md](docs/STATUS.md)**.

## Quick start (NAS / Docker)

See **[deploy/README.md](deploy/README.md)** for step-by-step guides (Synology, QNAP, Unraid, TrueNAS,
generic Docker), remote access with Cloudflare Tunnel, and hardware transcoding.

## Security

How ViauCloudy protects accounts, payments, media and the NAS, what stays the operator's job, and how to report
a vulnerability: **[SECURITY.md](SECURITY.md)**.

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

The full list (Stripe, store accounts, legal texts, hosting):
[docs/STATUS.md](docs/STATUS.md#what-the-operator-must-provide).
