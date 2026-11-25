# ViauCloudy API contract (v1)

Base path: `/api/v1`. JSON everywhere (`content-type: application/json`) except media streams, images and the
Stripe webhook. Interactive OpenAPI docs are served at `/api/docs`.

This document is the **source of truth** shared by the server modules and every client (web, mobile, TV).
Each domain section names its owning server module (`apps/server/src/modules/<module>`), which also owns
`packages/contracts/src/<module>.ts` (zod schemas + types) and `packages/api-client/src/<module>.ts`
(typed client methods).

## Conventions

- IDs are UUIDs. Timestamps ISO-8601 UTC. Durations/positions are integer **milliseconds**. Money is integer
  minor units (`priceCents`) + lowercase ISO currency (`usd`).
- Errors: non-2xx responses are `{ "error": { "code": string, "message": string, "details"?: unknown } }`.
  Codes are listed in `packages/contracts/src/common.ts` (`ErrorCodes`). Clients branch on `code`, never on
  message text.
- Pagination: `?cursor=&limit=` → `{ items, nextCursor }` (`nextCursor: null` at the end).
- Auth levels used below:
  - **public** — no token.
  - **account** — valid access token (`Authorization: Bearer <accessToken>`).
  - **profile** — account + a selected profile (`pid` claim). Fails with `403 profile_required`.
  - **entitled** — profile + active subscription (staff are always entitled). Fails with `403 subscription_required`.
  - **admin** — role `admin` or `owner`. **owner** — role `owner`.
- Images: every artwork field is an opaque key. URL = `GET /api/v1/images/{key}?w={width}&format=webp|jpeg`
  (public, long-cache). Allowed widths are snapped to: 92, 154, 185, 342, 500, 780, 1280, 1920, 3840.

## Authentication model

- **Access token**: HS256 JWT, 15 min TTL. Claims `sub` (user id), `role`, `sid` (session), `did` (device),
  `pid` (selected profile or null).
- **Refresh token**: opaque, 30-day sliding TTL (90 days for TV platforms), **rotated on every use**. Reuse of
  an already-rotated token revokes the whole session (theft detection).
  - Native apps store it in secure storage and send it in the body of `POST /auth/refresh`.
  - The web app sends header `X-Client: web`; the server then sets the refresh token as an httpOnly,
    `SameSite=Lax`, `Secure` (when PUBLIC_URL is https) cookie `vc_refresh` scoped to path `/api/v1/auth`,
    and omits it from JSON bodies. `POST /auth/refresh` reads the cookie when the body has no token.
- **Profile selection**: `POST /auth/profile` returns a new access token whose `pid` is the selected profile.
  The session remembers the profile so refreshed tokens keep it.
- **TV sign-in**: device authorization flow (like "visit example.com/activate and enter code").

## system (module: `system`) — owned by the auth/account agent

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | public | `{ status: 'ok', version, uptimeSeconds, database: 'ok' \| 'error' }` |
| GET | `/system/info` | public | `{ name, version, setupRequired, registrationOpen, billing: { enabled, publishableKey, currency }, metadata: { tmdb: bool, tvdb: bool }, publicUrl, activationUrl }` — `setupRequired` is true while no user exists; the first registered account becomes **owner**. |

## auth (module: `auth`)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/auth/register` | public (rate-limited) | `{ email, password (min 8), displayName?, device: DeviceInfo }` → `AuthTokens`. 403 `forbidden` when registration closed (except first user). 409 `conflict` on duplicate email. Creates a default profile named after `displayName` (or the email local part). |
| POST | `/auth/login` | public (rate-limited 10/min/ip) | `{ email, password, device: DeviceInfo }` → `AuthTokens`. 401 `invalid_credentials`, 403 `account_disabled`. |
| POST | `/auth/refresh` | public | `{ refreshToken? }` (or `vc_refresh` cookie) → `AuthTokens` (rotated). 401 `unauthorized` if invalid/expired/revoked/reused. |
| POST | `/auth/logout` | account | `{}` → `{ ok: true }`; revokes current session; clears cookie. |
| GET | `/auth/me` | account | → `Me` |
| POST | `/auth/profile` | account | `{ profileId, pin? }` → `AuthTokens` with `pid`. 403 `profile_pin_required` / `invalid_pin`. |
| POST | `/auth/password/forgot` | public (rate-limited) | `{ email }` → `{ ok: true }` always (no enumeration). Emails a link `${PUBLIC_URL}/reset-password?token=…` (1h TTL). |
| POST | `/auth/password/reset` | public | `{ token, password }` → `{ ok: true }`; revokes all sessions. |
| POST | `/auth/password/change` | account | `{ currentPassword, newPassword }` → `{ ok: true }`; revokes other sessions. |
| PATCH | `/auth/account` | account | `{ displayName?, email?, currentPassword (required when changing email) }` → `Me['user']` |
| POST | `/auth/device-code` | public (rate-limited) | `{ device: DeviceInfo }` → `{ deviceCode, userCode: "BCDF-GH23", verificationUrl, verificationUrlComplete, expiresIn: 900, interval: 5 }` |
| POST | `/auth/device-code/poll` | public | `{ deviceCode }` → `AuthTokens` once approved; otherwise 400 with code `authorization_pending`, `slow_down` (polled faster than `interval`), `expired_token`, or `forbidden` (denied). |
| GET | `/auth/device-code/{userCode}` | account | → `{ userCode, deviceName, platform, expiresAt }` (for the confirmation screen). 404 if unknown/expired. |
| POST | `/auth/device-code/approve` | account | `{ userCode, approve: boolean }` → `{ ok: true }` |

Shapes:
- `DeviceInfo = { name: string, platform: Platform, appVersion?: string }`
- `AuthTokens = { accessToken, refreshToken (omitted for X-Client: web), expiresIn (seconds), user: MeUser, profileId: string|null }`
- `MeUser = { id, email, displayName, role, createdAt }`
- `Me = { user: MeUser, profile: Profile|null, subscription: SubscriptionSummary|null, entitlements: EntitlementsSummary, deviceId }`
- `EntitlementsSummary = { active, planName, maxStreams, maxProfiles, maxQuality, downloadsEnabled, isStaff }`

## profiles (module: `profiles`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/profiles` | account | → `Profile[]` (ordered). |
| POST | `/profiles` | account | `{ name, avatar?, isKids?, maturityLevel?, language? }` → `Profile`. 403 `profile_limit_reached` when count ≥ entitlement `maxProfiles`. Kids profiles default to maturity 7 and can never exceed 7. |
| PATCH | `/profiles/{id}` | account | partial `{ name, avatar, isKids, maturityLevel, language, subtitleLanguage, audioLanguage, autoplayNextEpisode, autoplayPreviews }` → `Profile` |
| PUT | `/profiles/{id}/pin` | account | `{ pin: "1234" \| null, password }` → `{ ok: true }` (account password required to set/remove a lock) |
| DELETE | `/profiles/{id}` | account | → `{ ok: true }`. Cannot delete the last profile. |
| GET | `/profiles/avatars` | public | → `{ avatars: { key, url, category }[] }` (built-in avatar set served as static SVG under `/api/v1/profiles/avatars/{key}.svg`). |

`Profile = { id, name, avatar, avatarUrl, isKids, maturityLevel, hasPin, language, subtitleLanguage, audioLanguage, autoplayNextEpisode, autoplayPreviews }`

## devices (module: `devices`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/devices` | account | → `{ id, name, platform, appVersion, lastSeenAt, lastIp, current: boolean, createdAt }[]` (non-revoked) |
| DELETE | `/devices/{id}` | account | sign the device out (revoke its sessions, stop its streams) |
| POST | `/devices/sign-out-all` | account | revoke every session except the current one |

## billing (module: `billing`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/plans` | public | → `Plan[]` active plans ordered by `sortOrder` (what the pricing page renders). |
| GET | `/billing/subscription` | account | → `SubscriptionSummary \| null` |
| POST | `/billing/checkout` | account | `{ planId }` → `{ url }` Stripe Checkout URL (mode=subscription, trial if plan.trialDays). Free plans (price 0) activate immediately and return `{ url: "${PUBLIC_URL}/account?subscribed=1" }`. 409 if already subscribed (use portal / change-plan). 503 `billing_not_configured` when Stripe keys missing and plan is paid. |
| POST | `/billing/change-plan` | account | `{ planId }` → `SubscriptionSummary` (Stripe proration / swap price; manual→plan swap for free/manual). |
| POST | `/billing/cancel` | account | `{}` → `SubscriptionSummary` (cancel at period end). |
| POST | `/billing/resume` | account | `{}` → `SubscriptionSummary` (undo cancel at period end). |
| POST | `/billing/portal` | account | → `{ url }` Stripe Billing Portal (payment methods, invoices). |
| GET | `/billing/invoices` | account | → `{ id, number, amountCents, currency, status, createdAt, hostedInvoiceUrl, pdfUrl }[]` |
| POST | `/billing/webhook` | public (Stripe signature) | raw body; handles `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`. Idempotent via `stripe_events`. |

- `Plan = { id, slug, name, description, priceCents, currency, interval, trialDays, maxStreams, maxProfiles, maxQuality, downloadsEnabled, maxDownloadDevices, features: string[], isFeatured, libraryNames: string[] | null }`
- `SubscriptionSummary = { id, plan: Plan, provider, status, currentPeriodEnd, cancelAtPeriodEnd, trialEnd }`

## catalog (module: `catalog`) — all **entitled** unless noted; results are filtered by the profile's maturity level and the plan's libraries

| Method | Path | Description |
|---|---|---|
| GET | `/catalog/home?type=all\|movies\|shows` | → `{ billboard: Billboard \| null, rows: Row[] }`. Rows (when non-empty): Continue Watching, My List, Top 10 Today (most played last 7 days, fallback popularity; `kind: 'top10'` with rank), New Releases / Recently Added, New Episodes, Because you watched X, Trending (popularity), featured Collections, one row per major genre. Kids profiles get a kid-focused set. |
| GET | `/catalog/rows/{rowId}?cursor` | paginate a row (`{ items: TitleCard[], nextCursor }`) |
| GET | `/catalog/new-and-popular` | → `{ rows: Row[] }` (New on server, Coming this week (episodes with future air dates), Top 10 movies, Top 10 shows) |
| GET | `/catalog/browse?type=&genre=&sort=added\|title\|year\|popularity&cursor&limit` | → page of `TitleCard` |
| GET | `/catalog/genres?type=` | → `Genre[]` (only genres with visible titles) |
| GET | `/titles/{id}` | → `TitleDetail` |
| GET | `/titles/{id}/seasons/{seasonNumber}` | → `{ season: SeasonSummary, episodes: Episode[] }` |
| GET | `/titles/{id}/similar` | → `TitleCard[]` (shared genres, popularity) |
| GET | `/search?q=&limit=` | → `{ results: TitleCard[], people: { id, name, profileImage }[], suggestions: string[] }` (full-text + trigram; empty `q` returns popular searches/top titles) |
| GET | `/people/{id}` | → `{ id, name, profileImage, titles: TitleCard[] }` |
| GET | `/my-list?cursor` | page of `TitleCard` (most recent first) |
| PUT | `/my-list/{titleId}` | → `{ ok: true }` |
| DELETE | `/my-list/{titleId}` | → `{ ok: true }` |
| PUT | `/titles/{id}/rating` | `{ rating: 'down'\|'up'\|'love'\|null }` → `{ ok: true }` |
| DELETE | `/continue-watching/{titleId}` | hide from Continue Watching → `{ ok: true }` |
| GET | `/history?cursor` | viewing activity → page of `{ titleId, episodeId, title, episodeLabel, watchedAt, images }` |

- `Row = { id, title, kind: 'standard'\|'continue_watching'\|'top10'\|'my_list'\|'genre'\|'collection'\|'because_you_watched'\|'new_episodes', items: (TitleCard & { rank?: number, continue?: ContinueInfo })[], hasMore }`
- `ContinueInfo = { episodeId: string\|null, episodeLabel: string\|null, positionMs, durationMs, progress }`
- `Billboard = TitleCard & { overview, tagline, trailerYoutubeKey, playTarget: PlayTarget }`
- `PlayTarget = { titleId, episodeId: string\|null, positionMs: number, label: 'Play'\|'Resume'\|'Play S1:E1'\|... }`
- `TitleDetail = TitleCard & { overview, tagline, originalTitle, releaseDate, endDate, status, countries, studios, voteAverage, trailerYoutubeKey, cast: CreditPerson[] (top 15), crew: CreditPerson[] (directors/creators/writers), seasons: SeasonSummary[] (shows), playTarget: PlayTarget \| null, userState: TitleUserState, availableQualities: Quality[], audioLanguages: string[], subtitleLanguages: string[], collections: { id, name }[] }`

## playback (module: `playback`) — **entitled**

| Method | Path | Description |
|---|---|---|
| POST | `/playback/start` | `{ titleId, episodeId?, mediaFileId?, startPositionMs?, audioStreamIndex?, subtitle?: { kind: 'embedded'\|'external', id: string } \| null, maxQuality?, capabilities: ClientCapabilities }` → `PlaybackInfo`. Enforces subscription, maturity, plan libraries, plan `maxQuality`, and `maxStreams` (409 `stream_limit_reached` with `details.activeSessions`). |
| POST | `/playback/{sessionId}/progress` | `{ positionMs, state: 'playing'\|'paused'\|'buffering', bandwidthKbps? }` → `{ ok: true, stop?: { reason } }` — heartbeat every 10s; persists resume point; `stop` instructs the client to halt (killed by admin / plan change). |
| POST | `/playback/{sessionId}/stop` | `{ positionMs }` → `{ ok: true, nextEpisode: NextEpisode \| null }`; finalizes progress & history. |
| POST | `/playback/{sessionId}/switch` | `{ audioStreamIndex?, subtitle?, maxQuality?, positionMs }` → `PlaybackInfo` (new stream URL; reuses the session slot). |
| GET | `/playback/next/{titleId}?episodeId=` | → `NextEpisode \| null` |
| PUT | `/playback/progress` | offline sync: `{ items: { titleId, episodeId?, positionMs, durationMs, watchedAt }[] }` → `{ ok: true }` |
| GET | `/stream/{sessionId}/master.m3u8?token=` | HLS master playlist (stream token) |
| GET | `/stream/{sessionId}/{variant}/index.m3u8?token=` | HLS media playlist (full VOD playlist, seekable) |
| GET | `/stream/{sessionId}/{variant}/{segment}?token=` | HLS segment (`.ts` or `.m4s`/`init.mp4`) — transcoded on demand; seeking restarts the encoder at the requested segment |
| GET | `/stream/{sessionId}/file?token=` | direct play of the original file with HTTP Range support |
| GET | `/stream/{sessionId}/subtitles/{trackId}.vtt?token=` | WebVTT (converted from SRT/ASS/embedded text subs) |
| GET | `/stream/{sessionId}/trickplay.vtt?token=` (optional) | thumbnail sprite track for scrubbing previews |

- `ClientCapabilities = { platform, containers: string[] ('mp4','mkv','webm','ts'), videoCodecs: string[] ('h264','hevc','av1','vp9'), audioCodecs: string[] ('aac','ac3','eac3','opus','mp3','flac'), maxResolution: { width, height }, hdr: HdrFormat[], supportsHls: boolean, supportsDirectPlay: boolean, maxBitrateKbps?: number }`
- `PlaybackInfo = { sessionId, method: 'direct_play'\|'direct_stream'\|'transcode', streamType: 'hls'\|'file', streamUrl (absolute path incl. token), streamToken, durationMs, startPositionMs, quality, title: { id, title, type, logo, backdrop }, episode: (Episode & { label }) \| null, audioTracks: { index, language, label, codec, channels, isDefault }[], subtitleTracks: { id, kind, language, label, isForced, url (vtt) \| null, requiresBurnIn }[], selectedAudioIndex, selectedSubtitleId, markers: { introStartMs, introEndMs, creditsStartMs }, nextEpisode: NextEpisode \| null, heartbeatIntervalMs }`
- `NextEpisode = { titleId, episodeId, seasonNumber, episodeNumber, name, still, runtimeMinutes, label: "S1:E2" }`

Playback rules:
- Stream slots: a session counts against `maxStreams` while not ended and heartbeat younger than
  `playback.heartbeatTimeoutSeconds`. A background job ends stale sessions and kills their transcoders.
- Progress: `completed` once position ≥ 90% (`playback.completedThreshold`) or past `creditsStartMs`; completed
  episodes advance Continue Watching to the next episode. A `watch_history` row is written when ≥ 5 min or
  ≥ 50% was watched.

## library (module: `library`) — **admin**

| Method | Path | Description |
|---|---|---|
| GET | `/admin/libraries` | → `Library[]` with counts (`titleCount`, `fileCount`, `unmatchedCount`, `totalSizeBytes`) and scan status |
| POST | `/admin/libraries` | `{ name, type, paths: string[], metadataProvider?, language?, country?, scanIntervalMinutes?, watchForChanges? }` → `Library` (paths must exist and be inside `MEDIA_ROOTS`); queues an initial scan |
| PATCH | `/admin/libraries/{id}` | partial → `Library` |
| DELETE | `/admin/libraries/{id}` | removes library + its titles from the catalog (files untouched) |
| POST | `/admin/libraries/{id}/scan` | `{ full?: boolean }` → `{ ok: true }` |
| POST | `/admin/libraries/scan-all` | → `{ ok: true }` |
| GET | `/admin/libraries/scan-status` | → `ScanStatus[]` |
| GET | `/admin/fs/browse?path=` | folder picker restricted to `MEDIA_ROOTS` → `{ path, parent: string\|null, roots: string[], entries: { name, path, isDirectory }[] }` (directories only + count of media files) |
| GET | `/admin/media-files?status=unmatched\|missing\|all&libraryId&cursor` | → page of `{ id, path, libraryId, sizeBytes, durationMs, videoCodec, width, height, matchStatus, titleId, episodeId, parsed }` |
| POST | `/admin/media-files/{id}/assign` | `{ titleId, seasonNumber?, episodeNumber? }` → `{ ok: true }` (manual assignment) |
| POST | `/admin/media-files/{id}/ignore` | → `{ ok: true }` |

Scanner expectations (naming conventions documented in `docs/MEDIA_NAMING.md`):
- Movies: `/Movies/Inception (2010)/Inception (2010).mkv`, `Inception.2010.1080p.BluRay.x264.mkv`,
  optional `{tmdb-27205}` / `[imdbid-tt1375666]` tags, editions `{edition-Director's Cut}`.
- Shows: `/Shows/Breaking Bad (2008) {tvdb-81189}/Season 01/Breaking Bad - S01E01 - Pilot.mkv`, also `1x01`,
  multi-episode `S01E01-E02`, specials in `Season 00`/`Specials`.
- Sidecar subtitles: `Movie.en.srt`, `Movie.en.forced.srt`, `Movie.en.sdh.srt`, `Movie.spa.ass`.
- Ignore samples/extras folders (`Sample`, `Extras`, `Featurettes`, `Behind The Scenes`, `Trailers`) and files
  `*-sample.*`, `*-trailer.*`.

## metadata (module: `metadata`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/images/{key}?w=&format=` | public | Serves cached artwork resized with sharp (disk-cached per width/format; `Cache-Control: public, max-age=31536000, immutable`). |
| GET | `/admin/metadata/status` | admin | → `{ tmdb: { configured, ok, error? }, tvdb: { configured, ok, error? } }` (tests credentials) |
| GET | `/admin/titles/{id}/match-candidates?q=&year=&provider=` | admin | → `MatchCandidate[]` |
| POST | `/admin/titles/{id}/match` | admin | `{ provider, providerId }` → `{ ok: true }` |
| POST | `/admin/titles/{id}/refresh` | admin | `{ force?: boolean }` → `{ ok: true }` |
| POST | `/admin/metadata/refresh-all` | admin | queue refresh of every title → `{ ok: true, queued }` |

Provider strategy: movies → TMDB. Shows → TVDB when the library prefers TVDB and a TVDB key is configured,
otherwise TMDB; cross-fill missing fields/artwork from the other provider via external ids (`tvdb_id` ↔
`tmdb_id` ↔ `imdb_id`). Certifications use the library country (default US) → `maturityFromRating()`.

## admin (module: `admin`) — **admin**

| Method | Path | Description |
|---|---|---|
| GET | `/admin/stats` | → `{ users: { total, newLast30d }, subscriptions: { active, trialing, pastDue, canceledLast30d, byPlan: { planId, name, count }[] }, revenue: { mrrCents, currency }, library: { movies, shows, episodes, files, totalSizeBytes, unmatched }, streams: { active, transcoding }, plays: { last24h, last7d }, topTitles: { titleId, title, plays }[] }` |
| GET | `/admin/users?q=&cursor` | page of `{ id, email, displayName, role, createdAt, lastLoginAt, disabled, subscription: { planName, status, provider, currentPeriodEnd } \| null, profileCount, deviceCount }` |
| GET | `/admin/users/{id}` | user detail incl. profiles, devices, subscription history, recent activity |
| PATCH | `/admin/users/{id}` | `{ role? (owner only may grant admin), disabled?, displayName? }` |
| POST | `/admin/users` | create user `{ email, password, displayName?, role?, planId? }` |
| DELETE | `/admin/users/{id}` | delete (owner cannot be deleted) |
| POST | `/admin/users/{id}/subscription` | grant/replace manual subscription `{ planId, currentPeriodEnd?: string \| null, note? }` |
| DELETE | `/admin/users/{id}/subscription` | revoke manual subscription / cancel Stripe subscription immediately |
| GET/POST | `/admin/plans` | list (incl. inactive, with subscriber counts) / create `{ slug, name, description, priceCents, currency, interval, trialDays, maxStreams, maxProfiles, maxQuality, downloadsEnabled, maxDownloadDevices, restrictLibraries, libraryIds, features, isActive, isFeatured, sortOrder }` (syncs Stripe Product/Price when Stripe configured) |
| PATCH/DELETE | `/admin/plans/{id}` | update (price change creates a new Stripe Price) / delete (only without subscribers; else deactivate) |
| GET | `/admin/titles?q=&type=&libraryId=&status=&cursor` | page of titles with metadata status |
| GET/PATCH | `/admin/titles/{id}` | edit `{ title, overview, year, contentRating, maturityLevel, isLocked, isHidden, genres: string[] }` |
| PATCH | `/admin/episodes/{id}` | `{ name?, overview?, introStartMs?, introEndMs?, creditsStartMs? }` |
| GET/POST/PATCH/DELETE | `/admin/collections[/{id}]` | curated rows `{ name, description, showOnHome, sortOrder, titleIds: string[] }` |
| GET | `/admin/settings` | → `{ values: Record<key, value \| '••••••' (secrets masked)>, envOverridden: key[], secretsSet: key[] }` |
| PATCH | `/admin/settings` | partial `Record<key, value>` (secrets: empty string clears, masked value ignored) |
| GET | `/admin/sessions` | active playback sessions (`ActiveSessionInfo[]`) |
| DELETE | `/admin/sessions/{id}` | kill a stream |
| GET | `/admin/audit?cursor` | audit log page |
| GET | `/admin/jobs` | queue overview `{ name, queued, active, failed, lastCompletedAt }[]` |
