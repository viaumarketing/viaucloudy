# Vyntrix

**Your own media server for family and friends.** Install Vyntrix on your NAS or a spare computer, point it at
your movie and TV folders, and share it with the people you choose, for free. It looks and feels like the big
streaming services, but it is yours:

- **Media server** — runs in Docker on your NAS, scans your movie & TV folders, pulls metadata and artwork from
  **TMDB** and **TheTVDB**, and streams to any device (direct play or on-the-fly HLS transcoding with
  hardware acceleration).
- **Sharing** — invite people with a link. You decide per **access level** (for example "Family" and "Friends")
  how many screens they may use at once, how many profiles they get, the best picture quality and which
  libraries they see. Nobody pays anything.
- **Apps** — web player, **iOS / iPadOS / Android** phone & tablet apps, and **Android TV / Fire TV / Apple TV**
  and **Samsung Tizen / LG webOS** smart-TV apps.
- **Admin dashboard** — libraries, metadata fixes, users, access levels, invite links, live streams, settings.

## Features

| Viewer experience | Sharing & running it |
|---|---|
| "Who's watching?" profiles (kids profiles, maturity ratings, PIN locks) | Access levels: screens at a time, profiles, best quality (480p → 4K), which libraries |
| Billboard hero, horizontal rows, Top 10, Continue Watching, My List | Invite links: pick a level, how many people may use the link, when it expires and how long access lasts |
| Title pages with cast, seasons & episodes, "More like this" | Sign-ups closed by default; open them and new accounts can get a default level |
| Search with typo tolerance | Simultaneous-stream limits per access level, device management |
| Player: resume, audio & subtitle tracks, skip intro, autoplay next episode | TV sign-in with a code (`/activate`) |
| Ratings (not for me / like / love), "Because you watched" recommendations | Admin dashboard, audit log, OpenAPI docs at `/api/docs` |

## Repository layout

```
apps/server        Media server + REST API (Node 22, Fastify, PostgreSQL, ffmpeg)
apps/web           Website (sign-up, invite links, account) + web player + admin dashboard (Next.js)
apps/mobile        iOS / Android phone & tablet app (Expo / React Native)
apps/tv            Android TV / Fire TV / Apple TV app (Expo + react-native-tvos)
apps/tv-web        Samsung Tizen / LG webOS app (Vite + React)
packages/*         Shared contracts, API client, React hooks (app-core), design tokens
deploy/            Docker Compose stack, Caddy, NAS installation guides
docs/              Status, architecture, API contract, development, apps, demo & media naming guides
```

## Project status

Every part is built: media server, NAS deployment, web app with access levels and invite links, admin dashboard,
phone / tablet app and the TV apps. At the last full check (30 November 2026, before servers stopped selling plans)
all type checks and more than 2,100 automated tests passed, the production builds and the Docker install smoke test
succeeded, and a security review found 19 issues, all fixed.

Not verified yet: the apps on real phones, tablets and TVs and in the stores, TMDB / TheTVDB with real keys, GPU
transcoding, arm64 hardware and real NAS container apps. Offline downloads and casting are not included.

Details, part by part, and what you must provide yourself: **[docs/STATUS.md](docs/STATUS.md)**.

## Quick start (NAS / Docker)

See **[deploy/README.md](deploy/README.md)** for step-by-step guides (Synology, QNAP, Unraid, TrueNAS,
generic Docker), remote access with Cloudflare Tunnel, and hardware transcoding.

## Security

How Vyntrix protects accounts, invite links, media and the NAS, what stays the owner's job, and how to report
a vulnerability: **[SECURITY.md](SECURITY.md)**.

## Development

See **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)** and **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
The full API contract is in **[docs/API.md](docs/API.md)**.

To try it locally with a fictional demo catalog and ready-made accounts, run `pnpm install && pnpm stack up`
(PostgreSQL and ffmpeg required) — see **[docs/DEMO.md](docs/DEMO.md)**.

## Before you share

- **Your media, your responsibility.** Vyntrix is software; you are responsible for what you put on your server
  and who you share it with. Check what the law in your country allows.
- **Metadata licences.** TMDB's free API is for non-commercial use, which fits a server you share for free. Both
  TMDB and TheTVDB require attribution (shown in the apps' About screens).
- **App stores.** If you publish your own build of the apps: there is nothing to buy in them, people simply sign in
  with the account from your server. Review Apple's and Google's current guidelines before submitting.

The full list (store accounts, legal texts, hosting):
[docs/STATUS.md](docs/STATUS.md#what-the-operator-must-provide).
