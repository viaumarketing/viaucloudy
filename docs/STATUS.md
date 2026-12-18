# ViauCloudy: project status

What was asked for, what exists, how each part was checked, and what still needs real hardware, accounts or the
operator's own decisions. Status of 30 November 2026 (version 0.1.0; no release has been tagged yet).

The request was a media server like the big subscription streaming services, installable with Docker on a NAS, a
website that sells packages, phone, tablet and smart-TV apps, and movie and TV information and images from TMDB
and TheTVDB. It was built as **ViauCloudy**: an original product with its own name and visual identity that follows
the familiar streaming patterns (profiles, rows, Top 10, Continue Watching, autoplay) without copying any other
service's name, branding or design. "Packages" are subscription plans sold through **Stripe**. The phone, tablet
and TV apps follow the **reader-app** model: customers subscribe on the website and sign in to the apps.

On this page: [Summary](#summary) · [Checks that ran](#checks-that-ran) ·
[Follow-ups after the security review](#follow-ups-after-the-security-review) · [Each part in detail](#each-part-in-detail)
· [Not verified yet](#not-verified-yet) · [What the operator must provide](#what-the-operator-must-provide) ·
[Not included](#not-included)

## Summary

| Part of the request | What exists | Status |
|---|---|---|
| Media server like the big streaming services | `apps/server`: libraries, metadata, accounts, profiles, subscriptions, direct play and HLS transcoding | Complete, tested; GPU transcoding untested on real hardware |
| Installable with Docker, runs on a NAS | `deploy/`: Compose stack, installer, backup / restore / update, guides for six NAS / Linux systems | Complete, smoke-tested in Docker on amd64; not tried on a real NAS or on arm64 |
| A website that sells packages | `apps/web` storefront + `billing` module: plans, Stripe Checkout, customer portal, trials, invoices, account pages | Complete, tested against a mocked Stripe API; never run against a real Stripe account |
| The familiar streaming experience | Web app, player and admin dashboard in `apps/web`; the same features in the apps | Complete, checked in a browser against the demo catalog |
| Phone and tablet apps | `apps/mobile` (iOS, iPadOS, Android; Expo) | Complete in code; JavaScript bundles build; never run on a device; not in any store |
| Smart-TV apps | `apps/tv` (Android TV, Fire TV, Apple TV) and `apps/tv-web` (Samsung Tizen, LG webOS) | Complete in code; bundles and TV packages build; never run on a TV; not in any store |
| TV and movie information and images from TMDB and TheTVDB | `apps/server/src/modules/metadata` | Complete, tested against mocked provider responses; never called with real keys |

## Checks that ran

| Check | Result | How to repeat |
|---|---|---|
| Type checks of all 9 workspace packages | pass | `pnpm -r --if-present typecheck` |
| Server tests (Vitest, real PostgreSQL 16 and real ffmpeg 6.1) | 1,039 tests in 75 files pass | `pnpm --filter @viaucloudy/server test` |
| Web, app and shared-package tests | 1,316 tests in 85 files pass (web 538, app-core 338, design tokens 113, TV 104, Samsung / LG 102, phone and tablet 82, API client 39) | `pnpm -r --if-present --filter '!@viaucloudy/server' test` |
| Production builds | `next build` of the website, `expo export` (Android and iOS) of both Expo apps, `vite build` and the `.wgt` / `.ipk` packages of the Samsung / LG app, the server bundle | [CI.md](CI.md#ci), [APPS.md](APPS.md) |
| Demo stack end to end | `scripts/dev-stack.sh check`: health, home rows, artwork, direct play and a 480p transcode, Kids filtering, PIN lock, a lapsed account | [DEMO.md](DEMO.md) |
| Browser runs | Playwright (Chromium) against demo stacks: storefront, account pages, watch app, player and admin at desktop and phone widths; the phone app's web preview at phone and tablet sizes; both TV apps' previews at 1920 × 1080 driven only by the keyboard; the packaged webOS app from `file://` | [APPS.md](APPS.md) lists the TV runs |
| Docker install | `deploy/docker/smoke-stack.sh` on locally built amd64 images: install, first owner, library scan, HLS and direct play through Caddy, rate limits, container hardening, database user, backup / restore, the guard against a second database | [README-dev.md](../deploy/docker/README-dev.md#smoke-test-reviewer) |
| Security review | 8 areas, 19 findings (8 medium, 11 low), all fixed with regression tests; one follow-up (admin API and restricted profiles) fixed after it | [SECURITY.md](../SECURITY.md#security-review-november-2026) |

The type checks and both test runs above were repeated for this page on 30 November 2026, after the security fixes
and the follow-ups below, together with `next build` of the website. The other builds, the browser runs and the
Docker smoke test ran during development and the security fixes; CI ([CI.md](CI.md)) repeats the type checks, tests,
builds and deployment-file checks on every pull request.

### Follow-ups after the security review

- **Admin API and restricted profiles** (follow-up of authz-1): every admin and owner route now refuses a session
  with a kids or teen (below 18+) profile selected, or a token of a profile PIN-locked on another device since, with
  `403 forbidden` (`details.reason: 'restricted_profile'`); before, only the website's admin guard refused them.
  The device's current profile counts, not only the one its token names: a sign-in token kept from before a switch
  to a kids profile, or a token of a since deleted profile, is refused too. Setting or changing a PIN on a kids or
  teen profile signs out the other devices that have it open (as deleting it does) instead of dropping them to "no
  profile", which counts as a grown-up's sign-in. Staff without a profile or with an 18+ profile are unaffected.
  When only the server refuses (the page still shows a grown-up profile), the website and the apps re-read the
  session and send the request again (`SessionStore.recoverRefusedProfile` in app-core): after a PIN set on, or the
  deletion of, the selected 18+ profile on another device they continue without a profile (admin dashboard, account
  pages, billing and TV-code approval alike), and a profile made kids or teen elsewhere gets the restricted view
  ("Switch to a grown-up profile" on the dashboard). Such a device keeps the account's grown-up rights, staff rights
  included: a PIN locks a profile, not a device ([SECURITY.md](../SECURITY.md#staff-accounts)). Server tests cover
  kids, teen, PIN-stale, pre-switch and deleted-profile tokens of the owner and an admin on routes of every module
  with admin routes, the owner-only hook, and PINs set or changed on kids and teen profiles other devices have open
  (also racing a profile switch); app-core, api-client and website tests cover the re-read and retry (an account-page
  edit after the selected profile was deleted elsewhere is saved, not refused; a refresh that failed offline or while
  the server restarted is tried again on the next refusal instead of leaving the refusal in place until the token
  expires; a refresh answered after a profile switch, sign-in or sign-out made meanwhile no longer replaces the newer
  token; a refusal answered after the device signed out and into another account, or switched profile, is no longer
  sent again as that account or profile, while a profile pick that failed on a wrong PIN no longer blocks the retry);
  checked live on a demo stack (API calls as the owner and as `family@` made an admin, and the dashboard in
  Chromium).
- **Sending a request again** (clients, after reviews of the follow-up above): the api-client applies one rule to both
  of its re-sends, after the refresh on a `401` and after the restricted-profile recovery. A request goes out again
  only if the device stored no other tokens since it was sent (no sign-in, sign-out or profile switch, also not while
  the answer or the refresh was on its way), has no sign-in, sign-out or profile switch started since still on its
  way (the server may serve the new profile before its answer arrives, and a refreshed token would carry it), and only
  with a token of the same account (the `sub` of both tokens, read on the device, so a failed `/auth/me` can no longer
  let it through as another account); a token that cannot be read, or none, means no re-send. One request is sent at
  most four times and costs at most two refreshes, each re-send after a refusal the server gives before acting. A `401` answered after such a change no longer refreshes the new sign-in and sends the
  request as it. A session whose tokens turn out to be another account's (a browser tab's shared cookie) no longer
  keeps showing the previous account when `/auth/me` fails, nor when its answer lands after another change to the
  session (a `profile_required` patch, a later re-read that failed, a profile pick that failed), nor when the refresh
  that brings them comes during a profile pick (e.g. the pick's own `401`); it never shows an answer for tokens
  replaced meanwhile. A refresh answered with a `4xx` other than `401` or `403 account_disabled` (e.g. a proxy's `404`
  or `408` while the server restarts) no longer signs the device out, and neither does such an answer to `/auth/me` at
  startup (e.g. `429`). Requests sent together with an expired token cost one refresh, however late their `401`s
  arrive (each later one used to refresh and rotate the token again); one whose `401` arrives so late that the
  replacement token has expired too refreshes then, and a rejected refresh signs out as after any `401`. With a token
  store whose reads or writes are async, a sign-out or sign-in made while a refresh stores its answer is no longer
  undone, nor is the refresh token a late refresh rotated put back by a profile switch that read the store before it
  (the api-client writes tokens one at a time). A profile pick answered after the device signed out, signed in or
  picked another profile is dropped (`superseded`; the pickers, PIN pads and the website's profile menu show nothing
  for it — the menu used to open the PIN page, which picked the dropped profile again), and so is one answered after a
  sign-in started before it stored its tokens (its access token used to land next to the new sign-in's refresh token,
  whose refresh then let a kids screen's request through without a profile). The device then re-reads which profile
  the server has selected (it may have handled the dropped pick last) and follows it: before, its token replaced the
  newer one, so a newly signed-in account's requests could go out as the previous account, or a kids profile picked
  after it browsed on the earlier pick's adult token. A refusal arriving while the session is loading
  or could not be loaded no longer refreshes the token. In a browser, a profile of the same account picked in another
  tab is followed (the server checks the request again); a tab that missed another tab's sign-out sends its requests
  as the account signed in there until it has re-read the session (accepted, see
  [SECURITY.md](../SECURITY.md#accepted-limits)). Covered by api-client, app-core and website tests and the server's
  api-client test; not re-checked live.
- **Seek-storm test (media-1):** the server test that seeks a fast remux back and forth now bounds what replaced
  encoders leave on disk, and checks that the encoder each seek replaces keeps nothing outside the window around the
  new playhead. It used to bound every file, the running encoder's included, and failed now and then on a busy
  machine, where that encoder gets further before the throttle pauses it (44 files against a bound of 32 in one full
  run; reproduced with a busy event loop). The transcoder itself is unchanged.
- **Retry-After for the Samsung / LG apps:** CORS exposes the header (`Access-Control-Expose-Headers`), so a
  `429` on the TV says how long to wait (checked live with the packaged-style build loaded from `file://`).
- **`API_DOCS=false`** switches the public API reference (`/api/docs`, `/api/docs/json`) off; on by default
  (checked live with the production server bundle).
- **TMDB logo endpoint:** answers `204 No Content` instead of 404 while no logo is configured, so browsers no
  longer log a failed request on every page; the attribution keeps its placeholder.
- **Operator docs:** one free trial per card and what customers see ([payments.md](../deploy/guides/payments.md#one-free-trial-per-card));
  `TRANSCODE_PATH` on another volume than `DATA_PATH` (or the tmpfs add-on). Comments and test data no longer name
  other streaming services.

## Each part in detail

### 1. The media server

- **Where:** `apps/server` (Fastify, PostgreSQL, ffmpeg). Modules for auth, profiles, devices, billing, metadata,
  library scanning, playback, catalog, admin and system; the API is described in [API.md](API.md) and served as
  OpenAPI at `/api/docs`. Design: [ARCHITECTURE.md](ARCHITECTURE.md).
- **What it does:** scans movie and TV folders (naming rules in [MEDIA_NAMING.md](MEDIA_NAMING.md), sidecar and
  embedded subtitles, watches for changes), matches titles and downloads artwork, and streams them: **direct play**
  when the device can play the file within the plan's quality, otherwise **HLS** (remux, or transcode to H.264 /
  AAC, optionally HEVC) scaled down to the plan's maximum quality, with hardware acceleration through VAAPI, Intel
  Quick Sync or NVIDIA NVENC. It enforces plans (screens, profiles, quality, libraries), maturity ratings, PIN
  locks and simultaneous-stream limits on the server.
- **Run it:** `pnpm stack up` for a server and website with the fictional demo catalog ([DEMO.md](DEMO.md));
  `pnpm dev:server` for an empty one ([DEVELOPMENT.md](DEVELOPMENT.md)).
- **Verified:** the server tests above, including real ffprobe / ffmpeg runs on generated clips (scanning,
  direct play with ranges, HLS remux and transcode, seeking, subtitle extraction), the demo-stack check, and the
  Docker smoke test.
- **Not verified:** hardware transcoding on a real GPU (only the ffmpeg arguments for VAAPI, Quick Sync and NVENC
  are tested); how many streams a given NAS can serve, and very large libraries (the demo catalog has 16 movies and
  5 shows).

### 2. Docker on a NAS

- **Where:** `deploy/`: `docker-compose.yml` (PostgreSQL 16, media server, website, Caddy on port 8080, optional
  Cloudflare Tunnel) with add-ons for Intel / AMD and NVIDIA transcoding, transcoding in RAM, HTTPS on your own
  domain, a reverse proxy on the NAS and building from source; `scripts/install.sh`, `backup.sh`, `restore.sh`,
  `update.sh`; Dockerfiles for `linux/amd64` and `linux/arm64`; CI and release workflows in `.github/`.
- **Install:** [deploy/README.md](../deploy/README.md), with step-by-step guides for
  [Synology](../deploy/guides/synology.md), [QNAP](../deploy/guides/qnap.md), [UGREEN](../deploy/guides/ugreen.md), [Unraid](../deploy/guides/unraid.md),
  [TrueNAS SCALE](../deploy/guides/truenas-scale.md), [openmediavault](../deploy/guides/omv.md),
  [any Linux computer](../deploy/guides/linux.md) and [an old Mac such as a 2010 iMac](../deploy/guides/old-mac.md);
  remote access through Cloudflare Tunnel, Tailscale or your own
  domain ([remote-access.md](../deploy/guides/remote-access.md)).
- **Verified:** the Docker smoke test above (amd64, Docker Engine on Linux), `docker compose config` for all 128
  add-on combinations, `shellcheck` of the scripts and `caddy validate` of the Caddyfile (the CI **Deploy files**
  job).
- **Not verified:** the NAS vendors' own container apps (Container Manager, Container Station, Compose Manager,
  TrueNAS Apps, the openmediavault plugin): the guides follow their documentation but were not clicked through on
  real devices. The arm64 images (built by CI under emulation, never run on an arm64 machine here). The GPU add-ons
  on real hardware. A real Cloudflare Tunnel and a real certificate from Let's Encrypt. Publishing: the installer
  pulls `ghcr.io/viaumarketing/viaucloudy-server` and `-web`, which only exist once the Docker workflow has run on
  GitHub ([CI.md](CI.md#docker-images)); until then use the build add-on (`docker-compose.build.yml`).

### 3. The website that sells packages

- **Where:** `apps/web` (Next.js). Storefront: landing page with plans and FAQ, `/plans` with a comparison,
  sign-up and sign-in, Stripe Checkout and its return pages, `/account` (membership, invoices, profiles,
  devices), `/activate` for TV sign-in, help, about, and the operator's terms and privacy pages. Server side:
  `apps/server/src/modules/billing` (plans, Stripe Checkout, customer portal, webhooks, trials, promotion codes,
  optional Stripe Tax, plan changes, complimentary and free plans).
- **Run it:** in the demo stack payments are switched off and the owner grants plans by hand; with Stripe test keys
  in **Admin → Settings → Payments** the plan buttons go to Stripe Checkout
  ([payments.md](../deploy/guides/payments.md)).
- **Verified:** server tests against an in-memory fake of the Stripe gateway and the real Stripe SDK against a
  mocked Stripe HTTP API (exact request parameters, signed webhooks, retries and out-of-order events), the website's
  tests, and browser runs of the storefront and account pages. The security review probed checkout, webhooks and
  plan changes live.
- **Not verified:** a purchase, renewal, failed payment and cancellation against a **real Stripe account** (test
  mode first, see [payments.md](../deploy/guides/payments.md#6-test-a-purchase)), Stripe Tax, and email delivery
  through a real mail server.

### 4. The familiar streaming experience

- **Where:** `apps/web` route groups `(watch)` and `admin`, shared hooks in `packages/app-core`, design tokens in
  `packages/design-tokens`.
- **What it has:** "Who's watching?" profiles with Kids profiles, maturity levels and PINs; a billboard and rows
  (Continue Watching, Top 10, My List, new arrivals, new episodes, genres, collections, "Because you watched");
  Shows, Movies, New & Popular, search with typo tolerance, title and person pages with seasons and episodes; the
  player with resume, audio, subtitle and quality menus, skip intro / credits and the next episode (intros and credits are found automatically from chapter names or the theme music episodes share); scheduled releases ("Coming Soon" with a date for titles and seasons, set in the admin); seasons an admin hides from viewers; a "Watched" mark on episodes finished before (kept while rewatching); ratings. The
  admin dashboard covers libraries, titles and Fix match, collections, users and complimentary plans, plans and
  pricing, now playing, jobs, settings and the audit log.
- **Run it:** `pnpm stack up`, then sign in at `http://localhost:3000` with the demo accounts (for example
  `family@viaucloudy.test` for profiles, a PIN and Kids mode, `owner@viaucloudy.test` for the admin dashboard;
  [DEMO.md](DEMO.md#accounts)).
- **Verified:** the website's tests and browser runs at desktop and phone widths as subscribers on different plans
  (quality cap, screen limit), as a family with a PIN-locked and a Kids profile, as a lapsed customer, and as the
  owner in the admin dashboard.

### 5. Phone and tablet apps

- **Where:** `apps/mobile` (Expo SDK 58, iOS, iPadOS, Android); details in
  [APPS.md](APPS.md#phone--tablet-app-appsmobile).
- **What it has:** server address, sign-in, "Who's watching?", Home / New & Hot / Search / profile tabs, title and
  person pages, the player (Picture in Picture, AirPlay on iOS), settings, Kids mode and tablet layouts. No sign-up
  and no purchases in the app ([store rules](APPS.md#store-rules-reader-app)).
- **Build it:** `eas build` / `eas submit` ([APPS.md](APPS.md#build-and-submit-with-eas)); white-label branding from
  `brands/<brand>/`.
- **Verified:** type check, 70 tests, `expo export` for Android and iOS, and the web preview in a browser at phone
  (390 × 844) and tablet (1024 × 1366) sizes against a demo stack.
- **Not verified:** a native build on a device or simulator (expo-video, secure storage, Picture in Picture,
  AirPlay), and App Store / Google Play review.

### 6. Smart-TV apps

- **Where:** `apps/tv` for Android TV, Google TV, Fire TV and Apple TV (Expo with react-native-tvos), and
  `apps/tv-web` for Samsung Tizen and LG webOS (Vite); details in [APPS.md](APPS.md#tv-app-appstv) and
  [APPS.md](APPS.md#samsung-tizen--lg-webos-app-appstv-web).
- **What they have:** sign-in with a code shown on the TV (approved at `/activate`) or with email, profiles, rows,
  title pages, search, My List, settings, Kids mode and a remote-driven player.
- **Build it:** EAS profiles for Android TV, Fire TV (Amazon Appstore) and tvOS
  ([APPS.md](APPS.md#build-and-distribute-with-eas)); `package:tizen` / `package:webos` for Samsung and LG
  ([APPS.md](APPS.md#build-and-package)). Browser previews for development are described there too.
- **Verified:** type checks and tests (TV 92, Samsung / LG 90), the Android and tvOS bundles and `expo prebuild` of
  the TV projects, the `.wgt` and `.ipk` packages, and long keyboard-only browser runs of both apps
  ([what was verified](APPS.md#what-was-verified-and-what-needs-a-device),
  [Samsung / LG](APPS.md#what-was-verified-and-what-needs-a-tv)).
- **Not verified:** every real TV: the native focus engines and remotes, playback on the TVs' own players (4K, HDR,
  surround sound), secure storage on Fire OS, and the stores' certification.

### 7. TMDB and TheTVDB

- **Where:** `apps/server/src/modules/metadata`: TMDB for movies, TheTVDB for TV shows (TMDB as fallback and to
  fill gaps), matching by name and year or by an id in the folder name, details, cast, ratings, seasons and
  episodes, and artwork (posters, backgrounds, logos, episode stills, cast photos) downloaded once and served from
  the NAS in several sizes. Admins can **Fix match** a title by hand.
- **Run it:** enter the keys in **Admin → Settings → Metadata** (or `TMDB_API_KEY`, `TVDB_API_KEY`, `TVDB_PIN` in
  `.env`) before adding libraries ([metadata.md](../deploy/guides/metadata.md)); file naming:
  [MEDIA_NAMING.md](MEDIA_NAMING.md).
- **Verified:** the metadata tests against mocked provider responses (search, matching, details, episodes,
  translations, artwork, rate-limit retries). The demo catalog uses generated artwork and makes no provider calls.
- **Not verified:** real API keys against the live TMDB and TheTVDB services.

## Not verified yet

| What | Why | How to close it |
|---|---|---|
| Phone, tablet and TV apps on real devices | No devices or emulators were available | Build with EAS (`preview` profiles) and test on each platform ([APPS.md](APPS.md)) |
| Store submission | Needs the operator's store accounts | See "What the operator must provide" |
| Payments with real money | Only a mocked Stripe API was used | Stripe test mode, then a small live purchase ([payments.md](../deploy/guides/payments.md)) |
| TMDB / TheTVDB with real keys | No calls to the real services | Enter keys, add a small library, check matches ([metadata.md](../deploy/guides/metadata.md)) |
| GPU transcoding | No GPU in the test environment | [hardware-transcoding.md](../deploy/guides/hardware-transcoding.md#check-that-it-works) |
| arm64 (Raspberry Pi 5, ARM NAS) | Images are built for arm64 but never ran on one | Install on the device, play a file that needs a transcode |
| Real NAS container apps | No NAS available | Follow your NAS guide once before going live |
| Capacity | No load test | Watch **Admin → Now playing** while several people stream ([deploy/README.md](../deploy/README.md#1-what-you-need)) |
| Email delivery | No real mail server | Set up SMTP and send yourself a password reset |
| Remote access | No real tunnel or domain | [remote-access.md](../deploy/guides/remote-access.md) |

## What the operator must provide

- **Content rights.** Selling access to movies and shows needs a streaming licence for every title in every
  country you sell to. Discs, recordings and downloads do not include one, and Stripe's terms forbid selling access
  without the rights holder's permission. ViauCloudy has no DRM, which many licensors require
  ([SECURITY.md](../SECURITY.md#accepted-limits)).
- **Metadata licences.** TMDB's free API is for non-commercial use: a paid service needs a commercial agreement
  with TMDB. TheTVDB requires a licensed key for commercial use. Both require attribution, which the website and
  the apps' About screens show; the official TMDB logo has to be added by you (`TMDB_LOGO_URL`, see
  [metadata.md](../deploy/guides/metadata.md)).
- **Stripe.** An activated Stripe account, the secret key, a webhook with its signing secret, the customer portal
  set up, and your choice about tax (prices with VAT included, or Stripe Tax). Before you sell
  ([payments.md](../deploy/guides/payments.md#before-you-sell)).
- **Store accounts** for the apps: Apple Developer Program (iPhone, iPad, Apple TV), Google Play Console (phones,
  tablets, Android TV), Amazon Developer (Fire TV), Samsung Seller Office (Tizen), LG Seller Lounge (webOS), and an
  Expo account for EAS builds (`EXPO_TOKEN` for the release workflow, [CI.md](CI.md#mobile-and-tv-app-builds-eas)).
  Each store reviews the app; give the reviewers a demo account with an active membership.
- **Your own texts and identity:** terms of use, privacy policy, operator name and contact (**Admin → Settings →
  Legal**), the service name, and, if you rebrand the apps, your own icons and bundle ids
  ([APPS.md](APPS.md#white-label-builds)).
- **Hosting:** a NAS or Linux machine with enough upload bandwidth, a domain or tunnel with HTTPS, a mail server
  for password resets, off-site backups, and a security contact in
  [SECURITY.md](../SECURITY.md#reporting-a-vulnerability).
- **Software licences.** This repository has no licence file: decide under which terms you publish it. The server
  image bundles third-party software (Ubuntu packages including ffmpeg and the Intel media driver) under their own
  licences; check them before you redistribute the images.

## Not included

- **Downloads for offline viewing.** Plans have a downloads setting and the server accepts progress synced from
  offline viewing, but no app downloads titles yet, so the storefront does not advertise it.
- **Casting** to Chromecast / Google Cast devices (AirPlay works from the iOS app).
- **DRM** (see above), **two-factor sign-in** and **email verification at sign-up**.
- **Trailers.** The API carries the trailer reference from TMDB, but no app plays trailers.
- **In-app purchases** in the phone, tablet and TV apps: left out on purpose (reader-app model).
