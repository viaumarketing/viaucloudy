# Security

This page is for **operators**: the people who run ViauCloudy on their own NAS and sell subscriptions with it. It
explains how the software protects your customers' accounts, their payments, your media and the NAS itself, what
stays your job, which limits are accepted on purpose, and how to report a vulnerability.

On this page: [Reporting a vulnerability](#reporting-a-vulnerability) ·
[What ViauCloudy protects](#what-viaucloudy-protects) · [Your responsibilities](#your-responsibilities) ·
[Accepted limits](#accepted-limits) · [Security review, November 2026](#security-review-november-2026)

## Reporting a vulnerability

> **Operators: put your own contact here before you publish this page**, for example a dedicated address such as
> `security@your-domain.example` (an address of your business, not a private person's).
>
> **Security contact:** _not set yet_

If you found a weakness in a ViauCloudy service:

- **Do not open a public issue** or post details in a forum. Send them privately to the contact above.
- Describe what you found, the steps to reproduce it, and the version (open `https://<site>/api/v1/health` and copy
  `version`). Leave out passwords, payment details and other people's data.
- Only test against accounts you own. Do not access other customers' data, disrupt the service or run load tests.

Operators who receive a report: confirm it, check whether the newest ViauCloudy version already fixes it
([updates](deploy/README.md#5-updates)), and pass software problems on to the ViauCloudy maintainers privately: through
the repository's private vulnerability reporting (GitHub: **Security → Report a vulnerability**) where it is
switched on, never in a public issue. If a secret may have leaked, rotate it (see [Secrets](#secrets-and-logs)).

Security fixes are made in the newest version. Run `stable` or a recent fixed version
(`VIAUCLOUDY_VERSION` in `.env`) and update regularly.

## What ViauCloudy protects

### Accounts and passwords

- **Password storage:** argon2id (19 MiB memory, 2 passes), 8 to 256 characters. A sign-in for an unknown email
  costs the same time as one for a real account.
- **Guessing limits:** sign-in is limited per visitor address (10 a minute) **and** per account (10 wrong passwords
  in 15 minutes, after which even the right password waits; unknown emails behave the same). Screens that ask for
  the current password (password change, email change, profile PIN) allow 10 wrong tries per account in 15
  minutes. Sign-up stops telling a visitor address whether an email is taken after 5 tries an hour.
- **Password reset:** the link carries a 256-bit single-use token (stored only as a hash), works for 1 hour, and
  only the newest link works. It is built from `PUBLIC_URL`, never from the request. "Forgot password" answers the
  same, in the same time, for known and unknown emails, and sends at most one mail per 5 minutes and three an hour
  per account. A reset signs the account out everywhere and stops its streams.
- **Email change** needs the current password, notifies the old address and voids open reset links.
- **The owner:** the first account on a new server becomes the owner (also when many sign-ups arrive at once). Nobody
  can become owner later, and the owner cannot be demoted, disabled or deleted. Sign-up can be closed
  (**Admin → Settings → General → Registration open**).

### Sessions and tokens

- **Access tokens** are signed (HS256, algorithm and issuer pinned) and live 15 minutes. Every request also checks
  in the database that the session is still signed in, the account is enabled and its role unchanged, so signing
  out, disabling an account or changing a role takes effect at once.
- **Refresh tokens** are random 256-bit values, stored only as a hash and replaced on every use. A token that was
  already replaced and turns up again ends the whole session and writes `session.token_reuse` to the audit log
  (two tabs refreshing at the same moment from the same device are allowed for 15 seconds). Sessions last 30 days
  since the last use, 90 days on TVs.
- **Website:** the refresh token sits in an `HttpOnly`, `SameSite=Lax` cookie sent only to `/api/v1/auth`
  (`Secure` when `PUBLIC_URL` is `https`); the access token lives only in the page's memory. **Apps:** the iOS
  Keychain / Android Keystore; Samsung and LG TV apps keep it in their own app storage.
- **Signing out** a device, "sign out everywhere", a password change (other devices) or a reset (all devices) end
  those sessions at once, stop their streams, and cancel TV sign-in codes that were approved but not yet used.
- **The signing key** is `JWT_SECRET` (at least 32 characters) or, when unset, 48 random bytes generated into
  `data/config/secret.key` (readable only by the server's user).

### TV sign-in with a code

The TV shows an 8-character code that is valid for 15 minutes and rate limited. Approving it on `/activate` needs a
signed-in account and an explicit **Approve** click on a page that names the device and platform. A code works
only for the account that approved it and only once. Kids and teen profiles cannot approve codes.

### Profiles and parental controls

- Maturity levels and plan libraries are enforced **on the server** for every list, search result, title page and
  playback, not just hidden in the apps.
- **Restricted profiles** (kids profiles and every profile below 18+) are for watching: they cannot add, delete or
  loosen profiles, approve TV codes, change billing or use the admin dashboard, not even on the owner's or an
  admin's account (the server refuses them on every admin route, not just the website).
- **Profile PINs** are 4 digits, stored hashed. Setting or removing one needs the account password. Wrong PINs are
  limited to 5 per profile in 15 minutes and 20 in 24 hours (the daily count survives restarts). Setting or changing
  a PIN sends every other device that had an 18+ profile open back to "Who's watching?"; devices that had a kids or
  teen profile open are signed out instead (a device without a profile counts as a grown-up's sign-in).
- **A PIN locks a profile, not a device.** A device sent back to "Who's watching?" (also when the 18+ profile it had
  open is deleted) keeps the account's grown-up rights: adding profiles, approving TV codes, managing the subscription
  and, on a staff account, the admin dashboard. Sign a device out under **Account → Devices** to take those away.

### Payments (Stripe)

- **Card details never reach your NAS:** customers pay on Stripe Checkout and manage cards in the Stripe customer
  portal.
- **Access comes only from Stripe's signed messages.** The webhook checks Stripe's signature on the exact bytes
  received, ignores repeats, and re-reads the subscription from Stripe before changing anything; a reconcile job
  re-syncs every 6 hours. The "payment successful" page grants nothing by itself. Without a webhook secret the
  webhook refuses everything.
- **Prices come from your plans,** never from the browser: checkout accepts only a plan id.
- **Plan changes are paid first.** An upgrade whose payment fails keeps the old plan; plan changes wait until a
  free trial has ended and an overdue invoice is paid.
- **One free trial per account and per card.** A trial started with a card that already had one is cancelled at
  once and audit-logged (`billing.trial_reused`).
- **Losing access is immediate.** Only Stripe subscriptions that are `trialing`, `active` or `past_due`, and
  complimentary or free plans that have not ended, give access. When access ends (cancelled, unpaid, expired or
  revoked), the account's streams stop.
- The Stripe secret key and webhook secret can only be changed by the owner and are never shown again.

### Media and streaming

- Every video request needs a **stream token** tied to one playback session of one account. It stops working when
  that playback ends: on stop, on sign-out, within about 3 minutes after the player stops sending heartbeats (with
  the default settings), or when the subscription ends.
- **Plan limits are enforced on the server:** maximum quality (a 720p plan gets a 720p stream even when it asks for
  4K), number of screens, libraries and maturity.
- Stream tokens are masked in the server's and Caddy's logs.

### The NAS: files, programs and network

- **Your media is mounted read-only.** Libraries and the admin folder browser are confined to `MEDIA_ROOTS`
  (`/media` in Docker); links that point outside are refused. The browser lists folders only, never file names.
- **ffmpeg runs without a shell** and may only open local files in known video container formats: file names never
  become command options, and a crafted file in a library cannot point ffmpeg at the network.
- **Transcoding space is bounded:** each playback gets its own folder that is removed when it ends, seeking cannot
  pile up files, and no new conversion starts when the disk is nearly full.
- **Artwork** is downloaded only from the TMDB and TheTVDB image servers over HTTPS, size-limited and checked to be
  an image. The server has no file upload.
- **Containers:** only Caddy publishes a port (8080; 80/443 with the HTTPS add-on). The database is on an internal
  network, the media server runs as your `PUID:PGID` without Linux capabilities, Caddy runs read-only, every
  container has `no-new-privileges`, and none can reach the Docker socket.
- **Database user:** the media server and `restore.sh` use `viaucloudy_app`, which owns the database but is no
  superuser, so SQL in a crafted dump cannot run programs on the database container. Backups carry checksums that
  `restore.sh` verifies.
- **Visitor addresses** (used by the rate limits) come from Caddy, which ignores addresses forged by visitors. The
  Cloudflare Tunnel entrance (`caddy:8090`) is not published, and the entrance for a reverse proxy on the NAS
  (`8091`) listens on `127.0.0.1` only.
- **Browser protection:** pages and API answers carry `nosniff`, a referrer policy and frame protection (no
  framing of `/activate`, account or PIN pages); HSTS is sent on HTTPS only. Errors never contain stack traces, SQL or
  the values you sent.

### Staff accounts

| | Owner | Admin |
|---|:---:|:---:|
| Libraries, titles, metadata fixes, collections, non-secret settings | yes | yes |
| Plans and prices; grant, revoke or cancel subscriptions (including a Stripe subscription, at once) | yes | yes |
| See customers' email addresses, IP addresses, devices, watch history and the audit log | yes | yes |
| Disable or delete customers, stop streams | yes | yes |
| Change secrets (Stripe keys, TMDB / TheTVDB keys, mail server) | yes | no (values are always masked) |
| Create, promote, demote, disable or delete admins | yes | no |
| Any of the above from a device on a kids or teen (below 18+) profile | no | no |

Staff rights belong to the grown-ups of a staff account, not to every profile on it: a kids or teen profile on the
owner's TV is refused by every admin and owner route of the API (403), not only by the website. The profile the
device has selected now counts, so a sign-in token kept from before the switch to a kids profile is refused too.
Setting or changing a PIN on a kids or teen profile signs out the other devices that have it open, so they cannot
come back without a profile. Staff open the dashboard without picking a profile, or from an 18+ profile.

A PIN set on an 18+ profile, or deleting one, does **not** take staff rights away from the other devices that had it
open. Only their sign-in tokens that still name that profile are refused (for up to 15 minutes). Those devices are
back at "Who's watching?", which counts as a grown-up's sign-in, so their next token (the website and apps fetch one
on their own) has full staff rights again. A request refused for such a token is sent once more with the new token,
but never for another account (the clients compare the account named by both tokens on the device, without asking
the server), and never after a sign-in, sign-out or profile switch made on that device since the request was sent,
also while that change is still on its way: the refusal stands then. In a browser, a profile of the same account
picked in another tab is followed, and the server checks the request again for it. To take admin access away from a
device, sign it out under **Account → Devices** of that staff account, or change its password, which signs out every
other device.

Admin changes are written to the audit log (**Admin → Audit log**). Give the admin role only to people you would
trust with your customer list and your revenue.

### Apps

- An address typed without `https://` falls back to plain `http://` only for home-network addresses. An explicit
  `http://` address on the internet asks first and then shows a **Not secure** badge.
- Sessions are stored per exact server address, so a session created over HTTPS is never sent over HTTP.
- The phone, tablet and TV apps sell nothing (reader-app model) and never write tokens to logs; media links carry
  only the short-lived stream token. Links that open the apps cannot change the server or sign anyone in or out.

## Your responsibilities

### Secrets and logs

- `.env` (database password, keys), `data/config/secret.key` and the backups are secret. The installer, the server
  and `backup.sh` create them readable only by their owner; keep it that way and never paste them anywhere.
- The settings table, and therefore every backup, holds your TMDB / TheTVDB, Stripe and mail-server keys in plain
  text, plus your customers' password hashes and emails. Store backups encrypted or on a private disk.
- **Without a mail server, password-reset emails (with their link) are written to the server log.** Set up email
  (**Admin → Settings → Email**), and treat `docker compose logs` output as secret: never post it unedited in a
  support request.
- If something leaked: change the key at its source (Stripe, TMDB, TheTVDB, mail provider) and enter the new one.
  Replacing `secret.key` (or `JWT_SECRET`) ends all access and stream tokens but does **not** sign anyone out, since
  sign-ins are kept in the database; to lock out one account, reset its password or disable it in **Admin → Users**.

### Access from the internet

- Only over HTTPS: Cloudflare Tunnel, Tailscale or your own domain with Caddy
  ([remote-access.md](deploy/guides/remote-access.md)). **Never forward port 8080**, or your NAS's own admin ports,
  on your router. Set `PUBLIC_URL` to the `https://` address people use.
- A tunnel must point at `caddy:8090`, a reverse proxy on the NAS at `127.0.0.1:8091`. Put an address in
  `TRUSTED_PROXIES` only for a proxy on **another machine** that you control.
- Set `CORS_ORIGINS` only when you ship the Samsung / LG apps, and then exactly as [APPS.md](docs/APPS.md) says.

### Updates

- Use `VIAUCLOUDY_VERSION=stable` or a fixed version for a paid service, and update with `scripts/update.sh`
  ([deploy/README.md](deploy/README.md#5-updates)); it makes a backup first.
- Keep the NAS operating system and Docker up to date as well, and switch off NAS services you do not use.

### Backups

- Run `scripts/backup.sh` every night and keep a copy off the NAS
  ([deploy/README.md](deploy/README.md#6-backups-and-restore)). Try a restore now and then.
- **Only restore backups you made yourself.** A backup replaces every account, password and setting.

### Staff and customer data

- Use an email you keep and a long, unique password for the owner account. ViauCloudy has no two-factor sign-in,
  so protect the owner's mailbox as well: it can reset the owner's password.
- Keep the number of admins small, remove the role when someone leaves, and look at the audit log.
- For a private server, close sign-up and create accounts in **Admin → Users**.
- You are responsible for your customers' personal data (emails, IP addresses, devices, viewing history): publish a
  privacy policy (**Admin → Settings → Legal**), answer deletion requests (**Admin → Users →** the member **→ Delete
  account**), and follow the data-protection law of the countries you sell to.

### Payments

- Start in Stripe test mode, follow [payments.md](deploy/guides/payments.md), and keep the webhook secret set.
- Your Stripe retry settings decide how long an overdue (`past_due`) customer keeps watching.

## Accepted limits

These are known and accepted, by design or as normal for this kind of software:

- **No DRM.** Streams are protected by accounts and short-lived tokens, not by encryption tied to a device. A
  subscriber can record what they watch, and a stream link works for as long as its playback session lives. Many
  studios require DRM before they license content: check your licences.
- **No two-factor sign-in, and email addresses are not verified at sign-up.**
- **Profiles share one account.** PINs and restricted profiles are household controls, not a security boundary
  between people who share the account; any of its devices can, for example, sign out the others.
- **TV sign-in codes can be phished** like every "enter this code" sign-in: approve only codes shown on your own
  screen. The page always names the device asking for access.
- **TV storage:** Samsung and LG apps keep their sign-in in the app's local storage; a few Android TV boxes with a
  broken Keystore fall back to the app's private storage.
- **Sign-in limits are kept in memory** (the daily PIN limit excepted), so a server restart resets them.
- **Plain-text secrets in the database and backups** (see above); encrypting them with a key kept in the same backup
  would add little.
- **The API reference at `/api/docs` is public** by default. It shows only what the source code shows; set
  `API_DOCS=false` in `.env` to switch it off.
- **Running the server outside Docker** trusts any `X-Forwarded-For` by default (`TRUST_PROXY=true`, meant for
  development). The Docker stack sets `TRUST_PROXY=1` and does not publish the server's port; see
  [DEVELOPMENT.md](docs/DEVELOPMENT.md) before running it any other way.
- **Updates come by version tag:** `install.sh` and `update.sh` download images by tag (not by digest) and the
  one-line installer runs without a checksum. The release download carries `SHA256SUMS.txt`, and the images carry
  build provenance and an SBOM.
- **A browser tab that missed another tab's sign-out.** The tabs of a browser share one sign-in, and a sign-out in
  one tab signs the others out (`BroadcastChannel`). A tab that missed that message (e.g. a browser without
  `BroadcastChannel`) learns that another tab signed in as someone else with its next token refresh. Until it has
  re-read who is signed in (one request), it still shows the previous account while its requests already go out as
  the new one: a change made from the previous account's page in that moment (e.g. an account edit) is made as the
  account signed in in the other tab.
- **Samsung / LG apps need `CORS_ORIGINS=null,file://`.** That also lets sandboxed web pages call the API, but only
  with credentials they hold themselves: the website's sign-in cookie is never sent to them. This browser
  behaviour was tested in Chromium only.

## Security review, November 2026

Before release the whole code base went through a security review in eight areas: authentication and sessions,
authorization and data isolation, media files / processes / downloads, billing and Stripe, the web app, the phone
and TV apps, deployment and supply chain, and the server platform. Each area was read in full and probed live
against throw-away demo stacks and Docker installs (forged tokens, cross-account requests, plan limits, Stripe
webhooks, path tricks, rate limits, header spoofing, backup restore and more).

The review confirmed **19 findings: 8 medium and 11 low, none high or critical** (one more was refuted). **All 19 are
fixed**, each with an automated regression test, and the affected apps were updated to match. One fix adds a
database table (migration `0003_trial_payment_fingerprints`, applied automatically at start-up). A follow-up of
authz-1 closed the same gap in the admin API (last row; not counted in the 19).

| Id | Severity | Problem (fixed) | Fix |
|---|---|---|---|
| auth-1 | medium | A TV code approved but not yet used survived "sign out everywhere" and password changes | Every sign-out of an account cancels its approved, unused codes |
| authz-1 | medium | Parental controls bound only kids profiles, not teen (13+) profiles | All profiles below 18+ are restricted the same way |
| media-1 | medium | Seeking around one video could fill the transcode disk | Old segments are removed, restarts capped, free space checked |
| billing-1 | medium | A plan upgrade took effect before it was paid | Upgrades are paid first; refused while an invoice is overdue |
| billing-2 | medium | A free trial on one plan could be moved to a dearer plan | No plan change during a trial |
| billing-3 | medium | New accounts gave the same person unlimited free trials | One trial per card (payment-method fingerprint) |
| apps-1 | medium | Apps fell back from https to http for internet addresses | http only for home-network addresses, warning otherwise |
| platform-1 | medium | Sign-in was limited per visitor address only | Added a per-account limit |
| auth-2 | low | A replayed refresh token could take over a session within the 15 s grace window | The grace window applies only to the same device |
| auth-3 | low | Sign-up and email change revealed which emails have accounts | Throttled per address / per account |
| auth-4, authz-2 | low | Setting a PIN did not affect devices that already had the profile open | Those devices go back to "Who's watching?" (signed out on a kids or teen profile) |
| auth-5 | low | The PIN limit reset on restart and never grew stricter | Daily limit kept in the audit log |
| media-2 | low | A disguised streaming manifest in a library could make the server fetch from the network | ffmpeg opens only local files in known formats |
| apps-2 | low | TV apps could send an https session to the http address of the same host | Sessions stored per exact address |
| deploy-1 | low | `restore.sh` loaded dumps as a database superuser | Server and restore use the non-superuser `viaucloudy_app`; checksums |
| platform-2 | low | Repeated "forgot password" requests could flood an inbox and void the link already sent | 5-minute cooldown, at most 3 mails an hour |
| platform-3 | low | The Synology guide's proxy setting let some clients forge their address | Separate `127.0.0.1:8091` entrance for proxies on the NAS |
| platform-extra-1 | low | "Forgot password" answered faster for unknown emails | Answers before any account-specific work |
| authz-1 follow-up | medium | A kids or teen profile session of the owner or an admin could call the admin API directly, e.g. to change a title's age rating or grant plans; only the website refused it | Every admin and owner route refuses restricted profile sessions (403), checked on the server for each request against the device's current profile (a token naming a profile deleted or PIN-locked since is refused until it is refreshed); a PIN set on a kids or teen profile signs out the devices that have it open; the website shows "Switch to a grown-up profile" |

What the review checked and found sound is summarised in [What ViauCloudy protects](#what-viaucloudy-protects);
the API-level rules are in [docs/API.md](docs/API.md#authentication-model).
