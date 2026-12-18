# Vyntrix API contract (v1)

Base path: `/api/v1`. JSON everywhere (`content-type: application/json`) except media streams and images.
Interactive OpenAPI docs are served at `/api/docs` (the OpenAPI document at `/api/docs/json`):
public by default; the server setting `API_DOCS=false` switches both off (they then answer `404 not_found`).

This document is the **source of truth** shared by the server modules and every client (web, mobile, TV).
Each domain section names its owning server module (`apps/server/src/modules/<module>`), which also owns
`packages/contracts/src/<module>.ts` (zod schemas + types) and `packages/api-client/src/<module>.ts`
(typed client methods).

## Conventions

- IDs are UUIDs. Timestamps ISO-8601 UTC. Durations/positions are integer **milliseconds**.
- Errors: non-2xx responses are `{ "error": { "code": string, "message": string, "details"?: unknown } }`.
  Codes are listed in `packages/contracts/src/common.ts` (`ErrorCodes`). Clients branch on `code`, never on
  message text.
- Pagination: `?cursor=&limit=` → `{ items, nextCursor }` (`nextCursor: null` at the end).
- Auth levels used below:
  - **public** — no token.
  - **account** — valid access token (`Authorization: Bearer <accessToken>`).
  - **profile** — account + a selected profile (`pid` claim). Fails with `403 profile_required`.
  - **entitled** — profile + access: an access level that has not ended (staff are always entitled). Fails with
    `403 subscription_required` (see **access**).
  - **admin** — role `admin` or `owner`. **owner** — role `owner`. Both also refuse a session that has a
    *restricted profile* selected (see "Restricted profile sessions"): `403 forbidden` with
    `details: { reason: 'restricted_profile' }`. A staff session without a profile, or with an 18+ profile, passes;
    the session's current selection counts, not only the token's `pid`.
- Response headers: every API response carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`;
  JSON responses also `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
  (routes that set their own, such as the avatar SVGs, keep theirs). Request logs never contain credential query
  parameters (`?token=` and the like are written as `REDACTED`); `GET /health` requests are not logged.
- Cross-origin (CORS): answered only for the origins in the server's `CORS_ORIGINS` (e.g. `null,file://` for the
  Samsung / LG apps), with credentials, the methods `GET, HEAD, POST, PUT, PATCH, DELETE`, and
  `Access-Control-Expose-Headers: retry-after` so those clients can read how long a `429 rate_limited` asks them to
  wait.
- Images: every artwork field is an opaque key. URL = `GET /api/v1/images/{key}?w={width}&format=webp|jpeg`
  (public, long-cache). Allowed widths are snapped to: 92, 154, 185, 342, 500, 780, 1280, 1920, 3840.

## Authentication model

- **Access token**: HS256 JWT, 15 min TTL. Claims `sub` (user id), `role`, `sid` (session), `did` (device),
  `pid` (selected profile or null).
- **Refresh token**: opaque, 30-day sliding TTL (90 days for TV platforms), **rotated on every use**. Reuse of
  an already-rotated token revokes the whole session (theft detection). Exception: the token rotated away last is
  accepted again for 15 s after its rotation (and rotated once more) — two tabs refreshing with the same cookie,
  or a retry after a lost response, are races, not theft. The window is anchored to the first rotation, and only
  applies to the client that performed it (same address and `User-Agent`): a replay from anywhere else within the
  window is treated as theft too (session revoked, `session.token_reuse` audited).
  - Native apps store it in secure storage and send it in the body of `POST /auth/refresh`.
  - The web app sends header `X-Client: web`; the server then sets the refresh token as an httpOnly,
    `SameSite=Lax`, `Secure` (when PUBLIC_URL is https) cookie `vc_refresh` scoped to path `/api/v1/auth`,
    and omits it from JSON bodies. `POST /auth/refresh` reads the cookie when the body has no token.
  - Only a refresh answered `401`, or `403 account_disabled`, ends a session in the api-client (it clears the stored
    tokens, `isRefreshRejection`); offline, `5xx`, `429` or any other `4xx` (e.g. a reverse proxy's `404` or `408`
    while the server restarts) keeps them for the next attempt, and the request that needed the refresh fails with its
    own error. App-core's session applies the same rule to `/auth/me` at startup. A `401` that arrives after another
    request's refresh already replaced the token is sent again with the new token, without a second refresh (under
    the rule for sending a request again, see **Restricted profile sessions**); only if the new token is refused as
    well (it expired too meanwhile) does it refresh, and a failed refresh is handled as after any `401`. With the
    restricted-profile recovery below, one request is sent at most four times and costs at most two refreshes; each
    re-send follows a refusal the server gives before acting.
- **Profile selection**: `POST /auth/profile` returns a new access token whose `pid` is the selected profile.
  The session remembers the profile so refreshed tokens keep it. Setting or changing the PIN of an 18+ profile
  (`PUT /profiles/{id}/pin`) clears that selection on the account's other sessions: their next refresh carries
  `profileId: null` ("Who's watching?", where the PIN is asked), and their outstanding access tokens answer
  `403 profile_required` on profile routes at once (a token naming a PIN-locked profile is only honoured while its
  session still has that profile selected). On a restricted (kids or teen) profile those sessions are signed out
  instead (refresh `401`, every token `401` at once): a session without a profile counts as a grown-up's.
- **Restricted profile sessions** (`pid` is a *restricted* profile: a kids profile, or any profile below 18+ — e.g. a
  teen's 13+; `isRestrictedProfile()` in contracts) are for watching: they may edit their own profile's
  name/avatar/languages/autoplay and tighten (never loosen) its restrictions (lower the level, turn kids mode on),
  but answer `403 forbidden` for adding or deleting profiles, editing other profiles, turning kids mode off /
  raising the maturity level, looking up or approving TV sign-in codes, using an invite link
  (`POST /invites/redeem`) and **every admin / owner route** (`/admin/*`, also on an owner's or admin's
  account). Otherwise the restrictions — and the PIN locks on grown-up profiles — could be sidestepped (a 13+
  profile creating an 18+ one, approving a TV code whose new session has no profile, or re-rating a title through
  the admin API). These 403s carry `details: { reason: 'restricted_profile' }` (`RESTRICTED_PROFILE_DETAILS` in
  contracts, `isRestrictedProfileError()` in app-core) and the message "… is not available on a restricted
  profile. Switch to another profile first." The session's current selection counts as well as the token's `pid`:
  an earlier token of the session (without a profile, or of an unlocked 18+ profile) is restricted once the session
  switched to a restricted profile. It fails closed: a token naming a deleted profile, or a PIN-locked profile its
  session no longer has selected, counts as restricted until the client refreshes. The refreshed token carries the
  session's current state, usually no profile, and with it the account's full rights (staff rights included): a PIN
  or a deletion takes the other devices off that 18+ profile, not off the account; only signing a device out does
  that. Clients built with app-core's `createAppClient` refresh on their own: while the session is loaded and shows
  no restricted profile, such a 403 refreshes the token once, reloads `/auth/me` and sends the request again
  (`SessionStore.recoverRefusedProfile`; when that refresh fails offline or while the server restarts, the next such
  403 tries again); if the re-read shows a kids or teen profile, or fails, the 403 stands. The api-client sends a
  request again (after this, or after refreshing on a `401`) only with an access token of the same account as the
  one it was sent with (the `sub` claim of both, read on the device) and only if the device stored no other tokens
  since (`HttpClient.tokenGeneration`) and has no sign-in, sign-out or profile switch started since still on its way
  (`HttpClient.changeIdentity`): never for another account, and never after a sign-in, sign-out or profile switch
  made by this client, counted from the moment it is sent. In a browser, a profile of the same account picked in
  another tab is followed (the tabs share one session); the server checks the request again for it. Setting a
  PIN on a restricted profile, and deleting one, signs out every other session that has it selected (its tokens
  answer 401 at once), so that device cannot refresh into a profile-less session; sessions on a deleted 18+ profile
  just fall back to "no profile selected". Clients hide the management controls when
  `SessionView.isRestrictedProfile` (app-core) is true.
- **Sign-out clean-up**: every revocation of an account's sessions (logout, `DELETE /devices/{id}`,
  `POST /devices/sign-out-all`, password reset or change, refresh-token reuse) also voids the account's approved but
  not yet redeemed TV sign-in codes: such a TV's next poll answers `400 forbidden`.
- **Brute-force limits** (on top of the per-address rate limits; in memory unless noted, answer `429 rate_limited`
  with `retry-after`, which CORS also exposes to the `CORS_ORIGINS`): sign-in 10 wrong passwords per account (email
  address as typed, known or not) per 15 min — then even the right password waits; the "current password" checks of a signed-in account (password change,
  email change, profile PIN set/remove) 10 per account per 15 min; profile PINs 5 per profile per 15 min and
  20 per profile per 24 h (counted in the audit log, so it survives restarts; setting a new PIN starts afresh).
- **TV sign-in**: device authorization flow (like "visit example.com/activate and enter code").

## system (module: `system`) — owned by the auth/account agent

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | public | `{ status: 'ok' \| 'degraded', version, uptimeSeconds, database: 'ok' \| 'error' }` — HTTP 200, or 503 with `status: 'degraded'` while the database is unreachable (Docker HEALTHCHECK). |
| GET | `/system/info` | public | `{ name, version, setupRequired, registrationOpen, metadata: { tmdb: bool, tvdb: bool }, publicUrl, activationUrl }` — `setupRequired` is true while no user exists; the first registered account becomes **owner**. `registrationOpen` is the admin setting `registration.open` (always true while `setupRequired`); with it off, people join with an invite link. |
| GET | `/system/legal` | public | `LegalInfo = { operatorName, contactEmail, terms: LegalDocument, privacy: LegalDocument }`, `LegalDocument = { markdown, url }` — the operator's Terms of Use and Privacy Policy from the admin settings `legal.*` (every field `null` until set). Clients render `markdown` (Markdown without raw HTML) when set, otherwise link to `url` (always `http(s)`); with neither the document has not been provided. `operatorName: null` → use `SystemInfo.name`. |

## auth (module: `auth`)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/auth/register` | public (rate-limited) | `{ email, password (min 8), displayName?, device: DeviceInfo, inviteCode? }` → `AuthTokens`. 403 `forbidden` when sign-ups are closed (`registration.open` off, the default) and no `inviteCode` was sent; the first account (the owner) can always sign up. `inviteCode` (the code of an invite link) works while sign-ups are closed and gives the account the invite's access level; an unusable code → 404 `invite_invalid`. Without a code, new accounts get the default access level when sign-ups are open and one is set, otherwise no access (see **access**). 409 `conflict` on duplicate email — at most 5 per client address (IPv6: per /64) and hour, after which every sign-up from that address answers 429 `rate_limited` for the rest of the hour (limits probing which addresses have an account). Creates a default profile named after `displayName` (or the email local part). |
| POST | `/auth/login` | public (rate-limited 10/min/ip) | `{ email, password, device: DeviceInfo }` → `AuthTokens`. 401 `invalid_credentials`, 403 `account_disabled`. 429 `rate_limited` (`retry-after`) after 10 wrong passwords for the address within 15 min, whatever the client address (also for unknown addresses). |
| POST | `/auth/refresh` | public | `{ refreshToken? }` (or `vc_refresh` cookie — only honoured together with `X-Client: web`) → `AuthTokens` (rotated). 401 `unauthorized` if invalid/expired/revoked/reused; 403 `account_disabled`. |
| POST | `/auth/logout` | account | `{}` → `{ ok: true }`; revokes current session; clears cookie. |
| GET | `/auth/me` | account | → `Me` |
| POST | `/auth/profile` | account | `{ profileId, pin? }` → `AuthTokens` with `pid`. 403 `profile_pin_required` / `invalid_pin`. 404 for another account's profile, or one deleted (e.g. from another device) while the request ran. |
| POST | `/auth/password/forgot` | public (rate-limited) | `{ email }` → `{ ok: true }` always (no enumeration; answered before the account-specific work runs, so the response time does not tell either). Emails a link `${PUBLIC_URL}/reset-password?token=…` (1h TTL). A link younger than 5 min is kept (no new mail), and at most 3 mails per account and hour are sent, so repeated requests can neither flood the inbox nor void the link already sent. |
| POST | `/auth/password/reset` | public (rate-limited) | `{ token, password }` → `{ ok: true }`; revokes all sessions. 400 `invalid_token` if unknown/expired/used. |
| POST | `/auth/password/change` | account | `{ currentPassword, newPassword }` → `{ ok: true }`; revokes other sessions. Wrong current password → 403 `invalid_credentials` (never 401, which clients treat as an expired token); 429 `rate_limited` after 10 wrong current passwords per account in 15 min. |
| PATCH | `/auth/account` | account | `{ displayName?, email?, currentPassword (required when changing email) }` → `Me['user']`. 403 `invalid_credentials`, 409 `conflict` (email taken; at most 5 per account and hour, then 429 `rate_limited` for email changes), 429 after 10 wrong current passwords in 15 min. An email change voids pending reset links and notifies the old address. |
| POST | `/auth/device-code` | public (rate-limited) | `{ device: DeviceInfo }` → `{ deviceCode, userCode: "BCDF-GH23", verificationUrl, verificationUrlComplete, expiresIn: 900, interval: 5 }` |
| POST | `/auth/device-code/poll` | public | `{ deviceCode }` → `AuthTokens` once approved; otherwise 400 with code `authorization_pending`, `slow_down` (polled faster than `interval`), `expired_token` (also for unknown codes and codes already redeemed), or `forbidden` (denied). |
| GET | `/auth/device-code/{userCode}` | account | → `{ userCode, deviceName, platform, expiresAt }` (for the confirmation screen). 404 if unknown/expired. 403 from a restricted profile session. |
| POST | `/auth/device-code/approve` | account | `{ userCode, approve: boolean }` → `{ ok: true }`. 404 if unknown/expired/redeemed or approved by another account; 403 from a restricted profile session. An approval the TV has not redeemed yet is voided by any sign-out of the account (see "Sign-out clean-up"). |

Shapes:
- `DeviceInfo = { name: string, platform: Platform, appVersion?: string }`
- `AuthTokens = { accessToken, refreshToken (omitted for X-Client: web), expiresIn (seconds), user: MeUser, profileId: string|null }`
- `MeUser = { id, email, displayName, role, createdAt }`
- `Me = { user: MeUser, profile: Profile|null, subscription: SubscriptionSummary|null, entitlements: EntitlementsSummary, deviceId }`
- `EntitlementsSummary = { active, planName, maxStreams, maxProfiles, maxQuality, downloadsEnabled, isStaff }` — what the account may do now, from its access level (`active: false` = no access; `planName` = the level's name). `Me.subscription` is the account's access (`SubscriptionSummary`, see **access**).

## profiles (module: `profiles`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/profiles` | account | → `Profile[]` (ordered). |
| POST | `/profiles` | account | `{ name, avatar?, isKids?, maturityLevel?, language? }` → `Profile`. 403 `forbidden` from a restricted session; 403 `profile_limit_reached` when count ≥ entitlement `maxProfiles`. Kids profiles default to maturity 7 and can never exceed 7. Names are unique per account (409 `conflict`). |
| PATCH | `/profiles/{id}` | account | partial `{ name, avatar, isKids, maturityLevel, language, subtitleLanguage, audioLanguage, autoplayNextEpisode, autoplayPreviews }` → `Profile`. Restricted sessions: own profile only, no loosening (403). |
| PUT | `/profiles/{id}/pin` | account | `{ pin: "1234" \| null, password }` → `{ ok: true }` (account password required to set/remove a lock; wrong password → 403 `invalid_credentials`, 429 after 10 in 15 min). Setting or changing a PIN sends the account's other sessions that have the profile selected back to "Who's watching?", or signs them out when it is a kids or teen profile (see "Profile selection"). Wrong PINs on `POST /auth/profile` are throttled: 5 per 15 min and 20 per 24 h per profile, then 429 `rate_limited` (also for the right PIN); a new PIN resets both. |
| DELETE | `/profiles/{id}` | account | → `{ ok: true }`. Cannot delete the last profile (409 `conflict`); streams playing on it are stopped; sessions that have a restricted profile selected are signed out. 403 from a restricted session. |
| GET | `/profiles/avatars` | public | → `{ avatars: { key, url, category, label }[] }` (built-in avatar set served as static SVG under `/api/v1/profiles/avatars/{key}.svg`; categories `clouds`, `creatures`, `space`, `bots`, `kids`). |

`Profile = { id, name, avatar, avatarUrl, isKids, maturityLevel, hasPin, language, subtitleLanguage, audioLanguage, autoplayNextEpisode, autoplayPreviews }`

## devices (module: `devices`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/devices` | account | → `{ id, name, platform, appVersion, lastSeenAt, lastIp, current: boolean, createdAt }[]` — devices that are not revoked and still have a live (unrevoked, unexpired) session; the current device first, then most recently seen. |
| DELETE | `/devices/{id}` | account | → `{ ok: true }`; signs the device out (revokes its sessions — its access tokens answer 401 at once — and stops its streams). Also voids approved, unredeemed TV sign-in codes of the account. 404 for unknown, already revoked or another account's device. |
| POST | `/devices/sign-out-all` | account | → `{ ok: true }`; revokes every session except the current one (and stops streams on those devices), and voids approved, unredeemed TV sign-in codes. |

## access (module: `access`)

Vyntrix servers never charge their viewers: the owner decides who may watch. An **access level** sets how many
screens, profiles and which picture quality and libraries an account gets; an account's **access** links it to a
level, until an optional end date. The API and the database keep the older names: an access level is a *plan*
(table `plans`, routes `/admin/plans`), an account's access a *subscription* (table `subscriptions`). Owners and
admins always have full access to their own server.

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/invites/{code}` | public (30/min per address) | → `InvitePreview` — what the invite page shows before someone signs up or signs in. 404 `invite_invalid` when the link cannot be used. |
| POST | `/invites/redeem` | account (10/min per address) | `{ code }` → `SubscriptionSummary`. The signed-in account uses an invite link: its access is replaced by the invite's level. 404 `invite_invalid`; 409 `conflict` for owners and admins (they already have full access); 403 `forbidden` from a restricted profile session. |
| GET | `/admin/plans` | admin | → `AdminPlan[]`: every access level incl. inactive, by `sortOrder`, then name. |
| POST | `/admin/plans` | admin | `CreatePlanRequest` → `AdminPlan`. 409 when the slug is taken. |
| PATCH | `/admin/plans/{id}` | admin | any subset of the `CreatePlanRequest` fields → `AdminPlan`. New limits and libraries apply at once to every account on the level. |
| DELETE | `/admin/plans/{id}` | admin | → `{ ok: true }`. Only for a level no account ever had: otherwise 409 `conflict` with `details.subscriptionCount` (deactivate it instead). Its invite links are deleted with it. |
| POST | `/admin/users/{id}/subscription` | admin | `{ planId, currentPeriodEnd?: string \| null, note?: string \| null }` → `SubscriptionSummary`. Gives the account that level (provider `manual`), replacing the access it has. `currentPeriodEnd` must be in the future (400); null or omitted = no end date. `note` max 500 characters, seen by staff only. |
| DELETE | `/admin/users/{id}/subscription` | admin | → `{ ok: true }`. Takes the account's access away now (its streams stop). 404 when it has none. |
| GET | `/admin/invites` | admin | → `AdminInvite[]`, newest first. |
| POST | `/admin/invites` | admin | `CreateInviteRequest` → `CreatedInvite`. The link is in this answer only. 404 for an unknown level, 400 for an inactive one. |
| DELETE | `/admin/invites/{id}` | admin | → `{ ok: true }`. The link stops working (`status: 'revoked'`); accounts that joined with it keep their access. Revoking a revoked link is a no-op; 404 for an unknown id. |

Shapes (schemas in `packages/contracts/src/access.ts`):
- `Plan = { id, slug, name, description, maxStreams, maxProfiles, maxQuality, downloadsEnabled, maxDownloadDevices, libraryNames: string[] | null }` — an access level as a viewer sees it (`libraryNames: null` = every library).
- `SubscriptionSummary = { id, plan: Plan, provider: 'manual' | 'free' | 'stripe', status, currentPeriodEnd: string | null }` — the account's access, also `Me.subscription` in `GET /auth/me` (`null` = no access). `currentPeriodEnd: null` = no end date.
- `AdminPlan = Plan & { isActive, isDefault, sortOrder, restrictLibraries, libraryIds: string[], subscriberCount, createdAt, updatedAt }` — `subscriberCount` = accounts that have the level now.
- `CreatePlanRequest = { slug, name, description? (default null), maxStreams? (1–20, default 2), maxProfiles? (1–10, default 5), maxQuality? ('480p' | '720p' | '1080p' | '2160p', default '1080p'), downloadsEnabled? (default false), maxDownloadDevices? (0–50, default 0), restrictLibraries? (default false), libraryIds? (default []), isActive? (default true), isDefault? (default false), sortOrder? (default 0) }` — `slug` lowercase letters, digits and dashes (max 40), `name` max 60, `description` max 1000 characters.
- `InvitePreview = { serverName, planName, accessDays: number | null, expiresAt: string | null }`
- `AdminInvite = { id, note, planId, planName, accessDays: number | null, maxUses, uses, expiresAt: string | null, revokedAt: string | null, status: 'active' | 'used_up' | 'expired' | 'revoked', createdBy: { id, email } | null, createdAt }`
- `CreateInviteRequest = { planId, note? (max 120, default null), maxUses? (1–100, default 1), expiresInDays? (1–365, or null = never; default 14), accessDays? (1–3650, or null = no end date; default null) }` — `note` says who the link is for ("Mom", "The Smiths"); `accessDays` counts from the day someone joins.
- `CreatedInvite = { invite: AdminInvite, code, url }` — `url` = `${PUBLIC_URL}/invite/<code>`.

Access behaviour:
- Where access comes from (`provider`): `manual` — given by an admin (`POST /admin/users/{id}/subscription`, or
  `planId` on `POST /admin/users`) or by an invite link; `free` — the default level, given at sign-up while sign-ups
  are open; `stripe` — bought on a server running an older version, which could sell plans. Such rows keep giving
  access until `currentPeriodEnd` and are never renewed. Vyntrix writes only the statuses `active` and `canceled`;
  `trialing`, `past_due` and the others come from those older versions (`trialing`, `active` and `past_due` give
  access).
- An account has at most one live access row: giving it a level (admin or invite link) ends the one it had. The
  current access (`/auth/me` `subscription`, the admin user list and detail) is the newest row that has not ended,
  preferring one that gives access; a row past its `currentPeriodEnd` counts as ended at once, even before the
  hourly job marks it. After every change the account's entitlements are re-read, and an account that lost access
  has its streams stopped (stop reason `subscription_ended`).
- Default level: at most one level has `isDefault`; setting it on one level takes it from the other (two admins at
  the same moment → `409`). An inactive level cannot be the default (`400`), and deactivating the default level
  clears it. While `registration.open` is on, `POST /auth/register` gives new accounts the default level (provider
  `free`), or no access when no level is the default. When the `plans` table is empty at start-up the server creates
  two levels, **Family** (4 screens, 5 profiles, 4K) and **Friends** (2 screens, 3 profiles, 1080p); neither is the
  default.
- `restrictLibraries: true` needs at least one library in `libraryIds` (`400`); unknown library ids → `400` with
  `details.unknownLibraryIds`.
- Invite links: the code is 128 random bits (URL-safe text). The server stores only its SHA-256 hash, so the link
  is returned once, by `POST /admin/invites`. Using a link (`POST /auth/register` with `inviteCode`, or
  `POST /invites/redeem`) takes one use inside a transaction that locks the link's row, so its last use cannot be
  taken twice. The new access ends `accessDays` after joining (`null` = no end date) and carries the note "Joined
  with an invite link …". `status` is worked out when the list is read: `revoked`, else `expired`, else `used_up`
  (`uses ≥ maxUses`), else `active`. A link that is unknown, used up, expired, revoked or points at an inactive level
  answers `404 invite_invalid` everywhere (one answer for all, so nothing tells which links exist).
- Audit log: `plan.create`, `plan.update`, `plan.delete`, `subscription.grant`, `subscription.revoke`,
  `invite.create`, `invite.revoke`, `invite.redeem`; `user.register` records the level and invite an account got.
- Job: `access.expire` (hourly) ends access past its `currentPeriodEnd`, whatever its provider, and stops the
  streams of accounts that lost access.

Access errors:

| Status | Code | When |
|---|---|---|
| 403 | `subscription_required` | **entitled** routes for an account without access: the server owner has to give it some (an admin, or an invite link) |
| 403 | `content_not_in_plan` | `POST /playback/start` for a title in a library the account's access level does not include |
| 403 | `forbidden` | `POST /auth/register` while sign-ups are closed and no invite code was sent; `POST /invites/redeem` from a restricted profile session |
| 404 | `invite_invalid` | `GET /invites/{code}`, `POST /invites/redeem`, `POST /auth/register` with `inviteCode`: the link is unknown, used up, expired, revoked or its level is inactive |
| 409 | `conflict` | `POST /invites/redeem` by an owner or admin; `DELETE /admin/plans/{id}` for a level accounts have (or had); a taken slug; two admins changing the default level at once |

Servers that sold plans also answered `billing_not_configured`, `payment_provider_error`, `payment_required` and
`invalid_signature`; those codes no longer exist.

## catalog (module: `catalog`) — all **entitled** unless noted; results are filtered by the profile's maturity level and the libraries of the account's access level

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

Catalog behaviour (schemas in `packages/contracts/src/catalog.ts`):
- Every route is **entitled** and filtered by `titleVisibility()`: profile maturity, the access level's libraries, enabled
  library, not hidden, at least one present media file. Invisible titles answer 404 (`/titles/*`, `PUT /my-list`,
  `PUT .../rating`, `/people/{id}` with no visible title).
- **Row ids** are self-describing and resolvable by `GET /catalog/rows/{rowId}`: `continue`, `top10`, `mylist`,
  `new`, `new-episodes`, `trending`, `coming`, `genre:<slug>`, `collection:<uuid>`, `because:<titleId>`, optionally
  suffixed `@movies` / `@shows` (rows of a filtered home page). Each `Row` also carries `nextCursor` (null when
  `hasMore` is false) to continue it directly; `GET /catalog/rows/{rowId}?cursor&limit` (default 20, max 50) →
  `{ id, title, kind, items, nextCursor }`.
- Home row order: Continue Watching, Top 10, My List, New Releases (added ≤ 60 days), New Episodes, Because you
  watched X, Trending Now, `showOnHome` collections (by `sortOrder`), up to 8 genre rows (most titles first).
  Kids profiles: Continue Watching, My List, Animation / Family / Kids genre rows, then the rest. ~20 items per row.
- Billboard: deterministic per profile per UTC day among the most popular + most recently added titles that have
  a backdrop.
- Continue Watching uses the profile's latest progress row per title: movies in progress; for shows the
  in-progress episode, or the next *available* episode after a completed one (specials only advance to later
  specials). Finished shows, completed movies and titles hidden via `DELETE /continue-watching/{id}` drop out.
- Top 10: distinct viewers over the last 7 days (then plays), topped up by popularity; items carry `rank`.
- Badges: `New Episodes` (show got media within 14 days, ≥ 1 day after it was added), else `Recently Added`
  (added within 14 days); `Coming This Week` items say `New Episode <Weekday>` / `Today` / `Tomorrow`.
- Cursors are opaque and bound to the listing (row / browse sort + filters) that issued them; a foreign,
  malformed or tampered cursor (including out-of-range key values) is `400 validation_failed`. Browse sorts:
  `added` (newest), `title` (A→Z by sort title), `year` (newest, then A→Z), `popularity` — all keyset-paginated
  (stable when titles are added while paging).
- Search ranks exact title > title prefix > word prefix (full text, `token:*`) > substring > typo-tolerant trigram
  match; titles of matching people follow. Title and people matching is case- and accent-insensitive (`pokemon` finds
  `Pokémon`, `strasse` finds `Straße`, straight/curly apostrophes are equal). Control characters in `q` are
  ignored. `q` max 200 chars; `limit` default 30 (max 60).
- History entries are `{ id, titleId, type, episodeId, title, episodeLabel ("S1:E3 · Name"), watchedAt, images, still }`.

## playback (module: `playback`) — **entitled**

| Method | Path | Description |
|---|---|---|
| POST | `/playback/start` | `{ titleId, episodeId?, mediaFileId?, startPositionMs?, audioStreamIndex?, subtitle?: { kind: 'embedded'\|'external', id: string } \| null, maxQuality?, capabilities: ClientCapabilities }` → `PlaybackInfo`. Enforces access (403 `subscription_required`), maturity (403 `maturity_restricted`), the access level's libraries (403 `content_not_in_plan`), its `maxQuality`, and `maxStreams` (409 `stream_limit_reached` with `details.activeSessions`). 503 `transcode_limit_reached` (`details.maxConcurrent`) when a transcode is needed and every transcoder slot is busy; 415 `unsupported_media` when the file cannot be played directly and the client does not support HLS (`details.reasons`), or an HLS stream would be needed for a file of unknown duration, or the stored file is not one of the accepted video containers (a manifest such as DASH / HLS found in a library is never opened); 404 when no playable file is left (or the title / file was deleted while the start ran); 401 when the device, profile or account was deleted while the start ran (the client refreshes and finds out which). |
| POST | `/playback/{sessionId}/progress` | **account** (no profile / access check) + the session must belong to the account (404 otherwise; also when its profile / title was deleted while the request ran — the session goes with it). `{ positionMs, state: 'playing'\|'paused'\|'buffering', bandwidthKbps? }` → `{ ok: true, stop?: { reason } }` — heartbeat every 10s; persists resume point; `stop` instructs the client to halt (see stop reasons below). A heartbeat for an ended session answers `stop` with the reason it ended. |
| POST | `/playback/{sessionId}/stop` | **account** + session ownership only (so ended access or a killed stream still saves its final position; 404 as for `progress`). `{ positionMs }` → `{ ok: true, nextEpisode: NextEpisode \| null }`; saves the final resume point (also when the session had already ended — unless it was `replaced` by a newer stream on the device, whose resume point wins) and ends the session (history). |
| POST | `/playback/{sessionId}/switch` | **entitled**; visibility is judged by the session's own profile. `{ audioStreamIndex?, subtitle?, maxQuality?, positionMs }` → `PlaybackInfo` (new stream URL; reuses the session slot). 410 `stream_ended` for an ended session; when the session cannot keep its slot (409 `stream_limit_reached`) or a switch into transcoding finds no free transcoder (503 `transcode_limit_reached`) the session is stopped. |
| GET | `/playback/next/{titleId}?episodeId=` | → `NextEpisode \| null` |
| PUT | `/playback/progress` | offline sync: `{ items: { titleId, episodeId?, positionMs, durationMs, watchedAt }[] }` → `{ ok: true }` |
| GET | `/stream/{sessionId}/master.m3u8?token=` | HLS master playlist (stream token) |
| GET | `/stream/{sessionId}/{variant}/index.m3u8?token=` | HLS media playlist (full VOD playlist, seekable) |
| GET | `/stream/{sessionId}/{variant}/{segment}?token=` | HLS segment (`.ts` or `.m4s`/`init.mp4`) — transcoded on demand; seeking restarts the encoder at the requested segment. Disk use per stream stays bounded: only a window of segments around the playhead is kept, at most 30 encoder (re)starts per stream and minute are accepted (`503 segment_not_ready` beyond that), and no encoder starts while the transcode folder's disk is nearly full (`503 transcode_limit_reached`) |
| GET | `/stream/{sessionId}/file?token=` | direct play of the original file with HTTP Range support |
| GET | `/stream/{sessionId}/subtitles/{trackId}.vtt?token=` | WebVTT (converted from SRT/ASS/embedded text subs) |

- `transcoding.alwaysTranscode` (boolean, default `false`, env `ALWAYS_TRANSCODE`) skips direct play and direct
  stream for every client with HLS: each stream is a transcode, capped at `transcoding.alwaysTranscodeMaxQuality`
  (`480p` … `2160p`, default `1080p`) as well as the access level's and a viewer's `maxQuality` (reason `transcode_forced`).
  Clients without HLS still get the original file.
- Transcodes are H.264 (High, 8-bit) + AAC. With the admin setting `transcoding.allowHevcOutput` and a hardware
  accelerator (`transcoding.hwAccel` vaapi / qsv / nvenc / videotoolbox; HEVC is never encoded in software), clients
  whose capabilities list `hevc` get HEVC (Main, 8-bit, about two thirds of the H.264 bitrate; master playlist
  `CODECS="hvc1.1.6…"`): in MPEG-TS segments when they also list `ts` and are not `web` / `ios` / `ipados` /
  `apple_tv`, otherwise in fragmented MP4 when they list `mp4` (or `mov`). fMP4 media playlists are
  `#EXT-X-VERSION:7` with `#EXT-X-MAP:URI="init.mp4?token=…"` and list `<n>.m4s` segments (`video/mp4`); MPEG-TS
  playlists list `<n>.ts` (`video/mp2t`). Requesting the other kind answers 404. Should the hardware HEVC encoder
  fail before the stream delivered anything, it continues as H.264; after that, segment requests answer
  `500 transcode_failed` and the client starts a new session (which gets H.264).
- `ClientCapabilities = { platform, containers: string[] ('mp4','mkv','webm','ts'), videoCodecs: string[] ('h264','hevc','av1','vp9'), audioCodecs: string[] ('aac','ac3','eac3','opus','mp3','flac'), maxResolution: { width, height }, hdr: HdrFormat[], supportsHls: boolean, supportsDirectPlay: boolean, maxBitrateKbps?: number }`
- `PlaybackInfo = { sessionId, method: 'direct_play'\|'direct_stream'\|'transcode', streamType: 'hls'\|'file', streamUrl (absolute path incl. token), mimeType ('application/vnd.apple.mpegurl' for HLS, else the original container's, e.g. 'video/mp4', 'video/x-matroska'), streamToken, mediaFileId (the file chosen), durationMs, startPositionMs, quality, title: { id, title, type, logo, backdrop }, episode: (Episode & { label }) \| null, audioTracks: { index, language, label, codec, channels, isDefault }[], subtitleTracks: { id, kind, language, label, isForced, isHearingImpaired, url (vtt) \| null, requiresBurnIn }[], selectedAudioIndex, selectedSubtitleId, markers: { introStartMs, introEndMs, creditsStartMs }, nextEpisode: NextEpisode \| null, heartbeatIntervalMs }`
- Subtitle track ids (`subtitleTracks[].id`, `selectedSubtitleId`, the `subtitle.id` sent back to start/switch and the
  `{trackId}` of the `.vtt` URL): `e<streamIndex>` for a text/image stream embedded in the file (ffprobe stream
  index, e.g. `e3`), the sidecar file's UUID for an external `.srt`/`.ass`/`.ssa`/`.vtt`. Image tracks
  (`requiresBurnIn`) have `url: null`; selecting one burns it into a transcode.
- Millisecond fields of requests (`startPositionMs`, `positionMs`, offline `positionMs`/`durationMs`) are integers
  0 … 2 147 483 647 (`MAX_MEDIA_MS`, the int4 columns they are stored in); larger values are `400 validation_failed`.
- `NextEpisode = { titleId, episodeId, seasonNumber, episodeNumber, name, still, runtimeMinutes, label: "S1:E2" }`

Playback errors (besides the auth / entitlement ones):

| Status | Code | When |
|---|---|---|
| 410 | `stream_ended` | any `/stream/...` URL or `switch` of a session that has ended (stopped, replaced, timed out, killed ...) — start a new one |
| 503 | `transcode_limit_reached` | every transcoder slot (`transcoding.maxConcurrent`) is busy: `start` (retry later) or a `switch` into transcoding (the session is stopped); segments: the transcode folder's disk is nearly full (less than 1 GiB, or 5% of it, free) |
| 500 | `transcode_failed` | ffmpeg could not produce an HLS segment (after one retry, and after falling back to software when a hardware encoder failed), the hardware HEVC encoder failed after the stream had delivered HEVC (start a new session), or subtitles could not be converted to WebVTT |
| 503 | `segment_not_ready` | an HLS segment was not produced in time, the encoder was repositioned by a newer request (seek / switch), more than 30 seeks in a minute restarted the encoder, or the server is shutting down — players retry the segment |
| 415 | `unsupported_media` | `start` / `switch`: no direct play and the client has no HLS (`details.reasons`); `start`: HLS needed for a file of unknown duration, or the file is not a video container (e.g. a DASH/HLS manifest saved as `.mkv`: ffmpeg/ffprobe only ever open files with the demuxers of real video files, see `lib/media-input.ts`); subtitles: a sidecar file too large to convert |
| 416 | `range_not_satisfiable` | direct play: the `Range` is outside the file (`Content-Range: bytes */<size>`) |

Stop reasons (`progress` → `stop.reason`; also stored as the session's end reason): `stopped` (the client's own
`stop`), `replaced` (a new stream started on the same device), `timeout` (no heartbeat within
`playback.heartbeatTimeoutSeconds`), `killed_by_admin`, `subscription_ended` (the account's access ended or was taken
away), `stream_limit_reached` (the access level no longer covers this stream, or a stale stream could not win its slot back), `transcode_limit_reached` (a stale transcode
could not get a transcoder back), `profile_deleted`, `library_deleted`, `account_disabled`, `account_deleted`.
Signing a device out (`logout`, `device_revoked`, `sign_out_all`, `password_change`, `password_reset`,
`refresh_token_reuse`, `profile_deleted` for a deleted restricted (kids / teen) profile) ends its streams with that reason too, but that
device's heartbeat then answers 401 because its token is no longer valid.

Playback rules:
- Stream slots: a session counts against `maxStreams` while not ended and heartbeat younger than
  `playback.heartbeatTimeoutSeconds`. A background job ends stale sessions and kills their transcoders.
- File selection skips media files that are missing (`isMissing`) or that ffprobe could not read (`probeError`);
  "next up" / `nextEpisode` skip episodes left without such a file, and `switch` answers 404 once a rescan marked the
  session's file that way. Every file (media and sidecar subtitles) is opened by its real path, which must lie inside
  `MEDIA_ROOTS`: a symlink escaping the roots answers 404 `not_found` (logged as a warning), at start and on every
  `/stream` request.
- Progress: `completed` once position ≥ 90% (`playback.completedThreshold`) or past `creditsStartMs`; completed
  episodes advance Continue Watching to the next episode. A `watch_history` row is written when ≥ 5 min or
  ≥ 50% was watched. `watch_progress.watched_at` remembers the last time an item was finished and is kept when it
  is started again: episode lists (`GET /titles/{id}/seasons/{n}`) answer `watched: true` for episodes finished
  before, also while `completed` is false for a new viewing (clients fall back to `completed` on older servers).

## library (module: `library`) — **admin**

| Method | Path | Description |
|---|---|---|
| GET | `/admin/libraries` | → `Library[]` with counts (`titleCount`, `fileCount`, `unmatchedCount`, `totalSizeBytes`) and scan status |
| GET | `/admin/libraries/{id}` | → `Library` |
| POST | `/admin/libraries` | `{ name, type, paths: string[], metadataProvider?, language?, country?, scanIntervalMinutes?, watchForChanges?, isEnabled? }` → `Library` (paths must exist and be inside `MEDIA_ROOTS`); queues an initial scan |
| PATCH | `/admin/libraries/{id}` | partial (`name, paths, metadataProvider, language, country, scanIntervalMinutes, watchForChanges, isEnabled, sortOrder`; not `type`) → `Library` |
| DELETE | `/admin/libraries/{id}` | removes library + its titles from the catalog (files untouched) |
| POST | `/admin/libraries/{id}/scan` | `{ full?: boolean }` (body optional) → `{ ok: true }` |
| POST | `/admin/libraries/scan-all` | → `{ ok: true }` (enabled libraries) |
| GET | `/admin/libraries/scan-status` | → `ScanStatus[]` (one per library) |
| GET | `/admin/fs/browse?path=` | folder picker restricted to `MEDIA_ROOTS` → `{ path: string\|null, parent: string\|null, roots: string[], entries: { name, path, isDirectory, mediaFileCount }[], mediaFileCount }` (directories only + count of media files) |
| GET | `/admin/media-files?status=all\|unmatched\|missing\|ignored\|matched\|probe_failed&libraryId&q&cursor&limit` | → page of `{ id, path, libraryId, sizeBytes, durationMs, container, videoCodec, width, height, hdr, edition, matchStatus, isMissing, probeError, titleId, episodeId, title, episode, parsed, addedAt, updatedAt }` |
| POST | `/admin/media-files/{id}/assign` | `{ titleId, seasonNumber?, episodeNumber? }` → `{ ok: true }` (manual assignment) |
| POST | `/admin/media-files/{id}/ignore` | → `{ ok: true }` |

Library behaviour (schemas in `packages/contracts/src/library.ts`):
- `Library = { id, name, type: 'movies'\|'shows', paths, metadataProvider, language, country, isEnabled, watchForChanges,
  scanIntervalMinutes (0 = never, else 15..10080), sortOrder, lastScanStartedAt, lastScanCompletedAt, createdAt, updatedAt,
  titleCount, fileCount, unmatchedCount, missingCount, unmatchedTitleCount, totalSizeBytes, scan: ScanStatus }`. Counts and
  sizes cover present, non-ignored files. Defaults: `metadataProvider` movies → `tmdb`, shows → `tvdb`; `language` /
  `country` from the `metadata.*` settings; scan every 360 min; watch for changes on.
- `ScanStatus = { libraryId, state: 'idle'\|'queued'\|'scanning', progress: 0..1\|null, currentPath, startedAt, lastSummary:
  { filesSeen, filesAdded, filesUpdated, filesMissing, titlesAdded, errors, durationMs }\|null }` (kept in server memory).
- Paths: absolute, no `..`, realpath inside `MEDIA_ROOTS` (symlink escapes refused) → `400 validation_failed` with
  `details.reason` (`not_absolute`, `traversal`, `outside_roots`, `not_found`, `not_directory`, `nested`); overlapping
  another library's folder (also via a symlinked alias) → `409 conflict`. Removing a path from a library flags its files
  missing at once, so the library that now holds that folder takes them over on its first scan.
- Folder browser: no `path` lists the roots (`path: null`); outside the roots → `403`, unknown folder → `404`, a file
  or `..` → `400`. `parent` is null at a root. Hidden, NAS system (`@eaDir`, `#recycle` …) and extras folders are omitted.
- Media files are sorted by path (keyset cursor). `assign`: the title must be in the file's library; movies take no
  season/episode, shows require both (season/episode rows are created when missing). Assignments and ignores survive
  rescans; assigning an ignored file un-ignores it. `parsed.manual` marks admin assignments.
- Scanner output used by other modules: stream/subtitle languages are ISO 639-1 (`en`, `pt-BR`); multi-episode files
  link to their first episode (`parsed.episodeNumbers` holds the range); date-based episodes are season = year,
  episode = MMDD; files that failed to probe (`probeError`) stay linked to their title. Every new title (and every show
  that gained episodes) gets a `metadata.refresh-title` job.
- Playable = present and probed without error (the playback file-selection rule). The catalog applies it everywhere
  (title visibility, episode `available`, play targets, qualities / languages, durations): a title whose only files
  failed to probe stays out of the catalog (but visible to admins) until a re-probe succeeds, and only playable files
  (new, or a successful re-probe of a failed one) bump "recently added".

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
| GET | `/images/{key}?w=&format=` | public | Serves cached artwork resized with sharp (disk-cached per width/format; `Cache-Control: public, max-age=31536000, immutable`, `ETag` → 304). `w` is snapped up to the allowed widths and never upscales; without `w`/`format` the original file is returned; `format` defaults to `webp`. Malformed keys → 400, unknown keys → 404. |
| GET | `/admin/metadata/status` | admin | → `{ tmdb: { configured, ok, error? }, tvdb: { configured, ok, error? } }` (tests credentials) |
| GET | `/admin/titles/{id}/match-candidates?q=&year=&provider=` | admin | → `MatchCandidate[]` (`{ provider, providerId, type, title, year, overview, posterUrl }`, best first). Defaults: `q`/`year` from the title, `provider` from the library strategy. 503 `metadata_not_configured`, 502 `metadata_provider_error`. |
| POST | `/admin/titles/{id}/match` | admin | `{ provider, providerId }` → `{ ok: true }`. Pins the identity (sets `isLocked`), clears the previous ids and refreshes from scratch; episodes/seasons of the previous identity that have no file and no watch activity are removed. 404 when the provider has no such id (previous state kept), 400 for TVDB + movie, 503 when the provider is not configured, 502 `metadata_provider_error` on a provider outage. |
| POST | `/admin/titles/{id}/refresh` | admin | `{ force?: boolean }` (body optional) → `{ ok: true }` — synchronous; locked titles only get empty fields filled unless `force` (an admin edit saved while a refresh runs wins). Provider failures never fail the request: the title is marked `failed`. |
| POST | `/admin/metadata/refresh-all` | admin | `{ force?: boolean, libraryId?: uuid }` (body optional) → `{ ok: true, queued }` — queues a `metadata.refresh-title` job per title. Jobs are deduplicated per title, forced and plain ones separately, so a plain refresh already waiting (e.g. from a scan) never swallows a forced one. |

Provider strategy: movies → TMDB. Shows → TVDB when the library prefers TVDB and a TVDB key is configured,
otherwise TMDB; cross-fill missing fields/artwork from the other provider via external ids (`tvdb_id` ↔
`tmdb_id` ↔ `imdb_id`). Certifications use the library country (default US) → `maturityFromRating()`.
Titles whose provider lookup finds no confident match (or with no API keys configured) are marked
`metadataStatus: 'unmatched'` and keep their file-name title/year (so do locked titles without provider ids, which
are never searched for); provider outages mark `failed` (retried by the daily `metadata.refresh-continuing` job,
which also refreshes still-airing shows for new episodes). Admin metadata actions are audit-logged
(`metadata.match`, `metadata.refresh`, `metadata.refresh_all`). Artwork is downloaded only over HTTPS from the
providers' hosts (`tmdb.org`, `themoviedb.org`, `thetvdb.com` and their subdomains; redirects included), at most 25 MB per file, into the local cache.

## admin (module: `admin`) — **admin**

| Method | Path | Description |
|---|---|---|
| GET | `/admin/stats` | → `{ users: { total, newLast30d, disabled }, access: { active, waiting, endedLast30d, byPlan: { planId, name, count }[] }, library: { movies, shows, episodes, files, totalSizeBytes, unmatched }, streams: { active, transcoding }, plays: { last24h, last7d }, topTitles: { titleId, title, plays }[] }` |
| GET | `/admin/users?q=&cursor` | page of `{ id, email, displayName, role, createdAt, lastLoginAt, disabled, subscription: { id, planId, planName, status, provider, currentPeriodEnd } \| null, profileCount, deviceCount }` (`subscription` = the account's current access) |
| GET | `/admin/users/{id}` | user detail incl. profiles, devices, access history, recent activity |
| PATCH | `/admin/users/{id}` | `{ role? (owner only may grant admin), disabled?, displayName? }` |
| POST | `/admin/users` | create user `{ email, password, displayName?, role?, planId? }` (`planId`: an access level to give the account) |
| DELETE | `/admin/users/{id}` | delete (owner cannot be deleted) |
| POST | `/admin/users/{id}/subscription` | give an account an access level, replacing its access `{ planId, currentPeriodEnd?: string \| null, note? }` (see **access**) |
| DELETE | `/admin/users/{id}/subscription` | take an account's access away now (see **access**) |
| GET/POST | `/admin/plans` | access levels: list (incl. inactive, with account counts) / create (see **access**) |
| PATCH/DELETE | `/admin/plans/{id}` | update / delete an access level (delete only when no account ever had it; else deactivate) |
| GET/POST/DELETE | `/admin/invites[/{id}]` | invite links: list / make (the link is shown once) / revoke (see **access**) |
| GET | `/admin/titles?q=&type=&libraryId=&status=&cursor` | page of titles with metadata status |
| GET/PATCH | `/admin/titles/{id}` | edit `{ title, overview, year, contentRating, maturityLevel, isLocked, isHidden, genres: string[] }` |
| PATCH | `/admin/episodes/{id}` | `{ name?, overview?, introStartMs?, introEndMs?, creditsStartMs? }` |
| PATCH | `/admin/seasons/{id}` | `{ availableFrom?: ISO date-time \| null, isHidden?: boolean }` (at least one) — schedule a season ("coming soon") and/or hide it from viewers; returns the title |
| POST | `/admin/titles/{id}/markers/detect` | detect skip-intro / credits markers again for a show → `{ queued }` (manual markers kept) |
| GET/POST/PATCH/DELETE | `/admin/collections[/{id}]` | curated rows `{ name, description, showOnHome, sortOrder, titleIds: string[] }` |
| GET | `/admin/settings` | → `{ values: Record<key, value \| '••••••' (secrets masked)>, envOverridden: key[], secretsSet: key[] }` |
| PATCH | `/admin/settings` | partial `Record<key, value>` (secrets: empty string clears, masked value ignored) |
| GET | `/admin/sessions` | active playback sessions (`ActiveSessionInfo[]`) |
| DELETE | `/admin/sessions/{id}` | kill a stream |
| GET | `/admin/audit?cursor` | audit log page |
| GET | `/admin/jobs` | queue overview `{ name, queued, active, failed, lastCompletedAt }[]` |

Admin behaviour (schemas in `packages/contracts/src/admin.ts`; access levels, access and invite links, libraries and
metadata matching are documented in their own sections):
- Every route is **admin** (`authenticate` + `requireAdmin`), so a restricted profile session of a staff account gets
  `403 forbidden` (`details.reason: 'restricted_profile'`) everywhere; staff sign in to the dashboard without a
  profile or with an 18+ one. The check is one primary-key lookup of the session and its profiles per request.
  Lists `/admin/users`, `/admin/titles`, `/admin/audit` are keyset-paginated (`?cursor&limit`, default 50, max 100;
  `/admin/users` also returns `total`); cursors are bound to the listing and sort (a foreign/malformed cursor is
  `400`). Filters: users `q` (email / display name substring), `role`, `disabled=true|false`; titles `q` (title /
  original title), `type`, `libraryId`, `status=matched|unmatched|pending|failed|locked` (`locked` = `isLocked`), `hidden=true|false`,
  `sort=title|added|updated` (`q` also matches a TMDB/TVDB id or IMDb `tt…` id); audit `action` (exact or dotted prefix: `admin.user` → `admin.user.*`), `actorId`,
  `targetType`, `targetId`.
- Staff rules: only the owner creates admins, grants/revokes admin and modifies or deletes other admins; the owner's
  role never changes and the owner cannot be disabled or deleted; nobody disables or deletes their own account.
  Role changes apply immediately — access tokens minted with the old role answer `401` (clients refresh and get the
  new role). Disabling revokes every session (tokens rejected at once) and stops the user's streams. Deleting ends
  the user's access first (and stops their streams). `POST /admin/users` creates the default profile like
  registration and, with `planId`, gives the account that access level (provider `manual`).
- `GET /admin/users/{id}` → user + `entitlements`, `profiles`, `devices` (incl. revoked), `subscriptions` (the access
  history with level names, `provider`, `status`, period, `canceledAt`, `note`, `grantedBy`), `recentActivity` (last
  20 `watch_history` entries), `activeSessions`. `subscription` (list and detail) is the same row `GET /auth/me`
  shows: newest non-terminal, entitled rows first, rows past their end date excluded. A `PATCH`/`DELETE` racing a concurrent role change of the target answers `409`.
- Title edits lock the title (`isLocked: true`) unless the request sends `isLocked: false` (toggling `isHidden` alone
  does not lock); `contentRating` recomputes `maturityLevel` via `maturityFromRating()` unless `maturityLevel` is
  given; `genres` replaces the genres by name (matched/created by slug). Episode markers: intro start/end set
  together with start < end ≤ credits start, all within the longest present file's duration when known; editing an
  episode's name/overview locks the show. Markers edited here get `markersSource: 'manual'` and are never replaced by
  detection.
- Scheduled releases ("Coming Soon"): `availableFrom` on a title (`PATCH /admin/titles/{id}`, does not lock) or a
  season (`PATCH /admin/seasons/{id}`); `null` releases at once. Before the date a title is left out of every row,
  grid and the billboard, but is listed in the `upcoming` row ("Coming Soon", soonest first), found by search, can be
  added to My List and has its page (`playTarget: null`, `comingSoon: { availableFrom, seasonNumber: null }`). A
  scheduled season of a playable show keeps the show everywhere, puts it in Coming Soon with
  `comingSoon.seasonNumber`, marks its episodes `available: false` with `availableFrom`, and is skipped by "next up"
  and autoplay. A show whose only seasons are scheduled behaves like a scheduled title. Cards get the badge
  "Coming Dec 12" / "Season 2 on Dec 12" (server time zone). `POST /playback/start` answers `403 coming_soon`
  (`details.availableFrom`) for scheduled titles / seasons.
- Hidden seasons: `isHidden: true` on a season (`PATCH /admin/seasons/{id}`, admin `seasons[].isHidden`) removes it
  for viewers everywhere: it is left out of the title page's `seasons` and `seasonCount` (cards too), its episodes
  page is `404`, "next up" / autoplay / the play button skip it, it never puts the show in Coming Soon, and
  `POST /playback/start` for its episodes is `404`. A show whose only seasons are hidden is not shown at all.
  `isHidden: false` brings it back; the files and watch history are kept.
- Marker detection (`markers` module, setting `library.detectMarkers`, default on): after each library scan and every
  15 minutes, the job `markers.detect` handles seasons with episodes never looked at (or with a newer file). Named
  chapters ("Intro", "Opening", "Credits", "Ending" …) win (`markersSource: 'chapters'`); otherwise the audio of the
  first ≤ 10 minutes and last ≤ 5 minutes is fingerprinted (Chromaprint via ffmpeg) and compared with the two
  neighbouring episodes on each side: the longest shared 15–180 s segment is the intro, the earliest shared ≥ 15 s
  segment near the end the credits (`fingerprint`). Admin episodes carry `markersSource`.
- Collections: also `GET /admin/collections/{id}` (titles in order) and `?kind=manual|tmdb` on the list; the slug is
  derived from the name (`-2`, `-3` … when taken) and regenerated on rename; `titleIds` (ordered, de-duplicated,
  must exist → else `400`) replaces the items.
- Settings: `GET` also returns `fields` (`{ key, secret, public, envVar, envOverridden, default }`). Besides the
  server, metadata, mail and transcoding keys: `registration.open` (boolean, default `false`: anyone may sign up;
  off, people join with an invite link, see **access**), `transcoding.allowHevcOutput`, `transcoding.alwaysTranscode` and `transcoding.alwaysTranscodeMaxQuality` (see playback) and the public legal texts `legal.operatorName`,
  `legal.contactEmail` (an e-mail address or `''`), `legal.termsMarkdown`, `legal.privacyMarkdown` (≤ 100 000
  characters each), `legal.termsUrl`, `legal.privacyUrl` (`http(s)` URL or `''`), served by `GET /system/legal`. `PATCH` validates
  everything before saving: unknown keys / invalid values `400`, secrets changed by a non-owner `403`, env-overridden
  keys `409` (re-sending the displayed value is ignored). String values are trimmed (a blank secret clears it) and
  `metadata.country` is stored upper-case (`^[A-Z]{2}$`). Changes are audit-logged without secret values.
- Stats: `access.active` counts viewer accounts (role `user`; staff always have access) that may watch now;
  `access.waiting` enabled viewer accounts without access, waiting for an admin to give them a level;
  `access.endedLast30d` accounts whose access ended in the last 30 days and that have none now; `access.byPlan`
  accounts per access level (every active level, plus inactive levels that accounts still have). Access past its end
  date never counts. `users.disabled` counts disabled accounts; `library` also has `unmatchedTitles` and
  `missingFiles`; `topTitles` (max 10, last 7 days) include `viewers`.
- Jobs: read from pg-boss' `pgboss.queue` / `pgboss.job` tables (internal `__pgboss__*` queues hidden; `queued`
  includes deferred and retrying jobs, plus `completed` counts); `[]` when jobs run in-process.
