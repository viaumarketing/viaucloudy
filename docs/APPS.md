# ViauCloudy apps

The native viewer apps of ViauCloudy. They talk to the same API as the web app (`/api/v1`, see
[API.md](API.md)) through the shared client layer: `@viaucloudy/api-client`, `@viaucloudy/app-core` (session,
query hooks, `PlaybackController`, device capability profiles) and `@viaucloudy/design-tokens`.

| App | Path | Platforms |
|---|---|---|
| Phone & tablet | `apps/mobile` | iOS, iPadOS, Android phones and tablets |
| TV | `apps/tv` | Android TV, Fire TV, Apple TV |
| Smart TV (web) | `apps/tv-web` | Samsung Tizen, LG webOS |

The phone & tablet app and the TV app are Expo (SDK 58) projects and share one React Native copy in the hoisted `node_modules`:
`"react-native": "npm:react-native-tvos@0.88.1-0"` (react-native-tvos is React Native 0.88.1 plus the TV
platforms, so the phone build is plain React Native). Keep the Expo, React Native and native-module versions of
both apps identical; align native modules with the installed Expo's `bundledNativeModules.json`
(`npx expo install --check` in the app folder). The Samsung / LG app is a Vite + React web app (see
[Samsung Tizen & LG webOS app](#samsung-tizen--lg-webos-app-appstv-web)).

## Shared rules of the apps

- **Server address: https, plain http only at home.** An address typed without a scheme is tried with
  `https://` only — except for a host on the home network, where `http://` is tried next (a NAS without a
  certificate): private, loopback, link-local and CGNAT/Tailscale IPv4 (`10/8`, `172.16/12`, `192.168/16`,
  `127/8`, `169.254/16`, `100.64/10`), IPv6 loopback / unique-local / link-local, single-label names (`nas`) and
  `.local`, `.lan`, `.home.arpa`, `.internal`, `.localhost` (`isLocalNetworkHost` in each app's
  `src/lib/serverAddress.ts`). A public name never falls back to http on its own: someone on the network path could
  otherwise block https and collect the password over http. An explicit `http://` address on a public name still
  works, after a "Not secure: your password would be sent unencrypted" step (the viewer chooses Connect again),
  and the sign-in screens and Settings then show a **Not secure** badge. `.ts.net` names count as public (use the
  `100.x` address, or https, which Tailscale provides for them).
- **Sessions are kept per exact server URL, scheme included** (`serverStorageKey`: `https_watch.example.com`), so a
  session issued over https is never sent to `http://` of the same host. Sessions stored by older versions under the
  scheme-less key move over once for an https server (`withLegacyTokenStorage` from app-core); an http server never
  inherits them, so viewers of an `http://` server sign in once more after updating.
- **Restricted profiles** (kids, or below 18+ such as a teen's 13+) are for watching: the server refuses profile
  management, TV-code approval, billing changes and the admin API from them (403 `forbidden` with
  `details.reason: 'restricted_profile'`, `isRestrictedProfileError` in app-core). The apps offer none of these
  (profiles, memberships and devices are managed on the website, which hides them for restricted profiles too; its
  admin dashboard shows "Switch to a grown-up profile"). When only the server refuses the profile (its token names a
  profile deleted or PIN-locked on another device since), every app re-reads the session first and sends the request
  again (`createAppClient` wires `SessionStore.recoverRefusedProfile`): after such a change it continues without a
  profile, and a profile made kids or teen elsewhere gets the restricted view. If the token refresh for that fails
  (offline, server restarting), the next refused request tries again and the viewer stays signed in (only a refresh
  the server rejects signs out, also when the app starts); a refresh answered after the viewer picked another profile
  never undoes that choice. A request is never sent again for another account, and never after a sign-in, sign-out or
  profile switch made on this device: when the viewer signed out and in, or picked another profile, before the answer
  arrived — also while that sign-out or pick is still on its way — the refusal (or a `401`) stands (a profile pick that
  failed on a wrong PIN does not count once it has failed). In a browser, a profile of the same account picked in
  another tab is followed.
- **A profile pick answered late** (e.g. a stalled connection) is dropped when the viewer signed out, signed in or
  picked another profile meanwhile, also when a sign-in started just before it stored its tokens first
  (`SessionStore.selectProfile` resolves `superseded`; every picker, PIN pad and the website's profile menu shows
  nothing for it): its token never replaces the newer sign-in, and a kids profile picked after it never browses on its
  token. The server switched the profile all the same: the app then fetches a new token, which says which profile the
  server has selected, and goes back to "Who's watching?" if that is not the one shown. In a browser, an account or
  profile that another tab switched to while a pick was on its way (also one that failed) is followed once the pick
  settles.
- **"Who's watching?" again** when a profile route answers 403 `profile_required` — a PIN was set on the profile
  from another device, which clears an 18+ profile's selection on every other device (`bindProfileRequired` and
  `leaveProfileOnProfileRequired` from app-core, for the catalog and the player). A device on a kids or teen profile
  is signed out instead and shows the sign-in screen.
- **Automatic quality step-down** (`PlaybackController`, every app): when playback keeps stalling — 3 stalls
  within 2 minutes, or one longer than 8 seconds — the controller switches to the next lower quality
  (`maxQuality`), which turns a direct-played original into a smaller converted stream the network can keep up
  with. Buffering within 4 s of a load or seek does not count, it waits 30 s before stepping down again, and it
  never overrides a quality the viewer picked. The web, TV and phone players show "Lowered to 1080p to stop
  buffering"; `autoQuality: false` turns it off.
- **Rate limits** (429 `rate_limited`): sign-in and PIN screens show the server's message — which limit, e.g. the
  daily PIN cap and how to reset the PIN — with the wait from `Retry-After` ("Try again in 12 minutes";
  `withRetryAfterDetails` + `rateLimitMessage` from app-core). The Samsung / LG apps run cross-origin: the server
  exposes the header to the `CORS_ORIGINS` (`Access-Control-Expose-Headers: retry-after`), so they show the wait
  too.

## Phone & tablet app (`apps/mobile`)

### What it does

- **Server address.** A build with a server baked in (`EXPO_PUBLIC_SERVER_URL`) goes straight to sign-in.
  Otherwise the first launch asks for the server address (`watch.example.com`, `192.168.1.20:8080`, a pasted web
  page or `/api/v1` URL), checks it with `GET /api/v1/system/info` (https; http as well only for a home-network
  address, see [Shared rules](#shared-rules-of-the-apps)) and remembers it. "Change server" on the sign-in screen
  and in Settings switches servers; sessions are stored per server URL.
- **Sign in** with email and password. "Forgot password?" opens the web app's `/forgot-password` page in the
  in-app browser. There is no sign-up and no purchase flow (see [Store rules](#store-rules-reader-app)).
- **No membership.** A signed-in account without an active subscription sees a neutral "Your account has no
  active membership" screen with "Check again" and "Sign out": no plans, prices or links to buy.
- **Who's watching?** Profile picker with PIN-locked profiles (four-digit PIN sheet, wrong PIN / rate-limit
  messages) and Kids profiles. "Switch profile" from the avatar in the top bar or the profile tab.
- **Tabs.** Home (billboard, Continue Watching, Top 10, My List, new arrivals, genre rows; Shows / Movies
  filters; pull to refresh; rows page in as you scroll), New & Hot (new on the server, episodes coming this week,
  Top 10 movies and shows), Search (as you type, typo tolerant, people, suggestions; popular titles when empty)
  and the profile tab (My List, switch profile, settings).
- **Title details.** Hero with title logo, Play / Resume (the server's play target), progress, Start over, My
  List, ratings (not for me / like / love), overview and credits (tap a name for the person page), seasons and
  episodes with progress and air dates, More like this.
- **Player** (expo-video: AVPlayer on iOS, ExoPlayer / Media3 on Android). HLS and direct play, chosen by the
  server from the device's capability profile (`ios`, `ipados`, `android`, `android_tablet`, capped to the
  screen). Custom overlay: play / pause, ±10 s, seek bar with the intro marked, elapsed / remaining time, skip
  intro, next episode, the up-next card with the autoplay countdown ("Watch credits" cancels it), audio and
  quality through the server's switch endpoint, subtitles (text tracks: the server's WebVTT drawn by the app over
  the video, switched without reloading the stream, because expo-video cannot side-load text tracks and the
  server's streams carry none; image tracks are burned in by the server), Picture in Picture, AirPlay (iOS),
  landscape full screen on phones (tablets keep their orientation), status and navigation bars hidden, screen
  kept awake.
  Heartbeats, resume points, stream limits and server stop instructions are handled by app-core's
  `PlaybackController` through an expo-video `PlayerAdapter` (`src/player/expoVideoAdapter.ts`).
- **Settings.** Autoplay next episode (a profile setting, synced to every device), mobile data quality (Save data
  480p + bitrate cap / Standard 720p / High 1080p / Best available; Wi-Fi always gets the plan's best), the account
  in read-only form (email, membership, what the plan includes), devices (sign one out, or all others), the
  server, About (versions, the operator's Terms and Privacy Policy, TMDB and TheTVDB attribution), sign out.
- **Kids mode.** Kids profiles get a kid-focused Home (the server filters every listing by maturity), a yellow
  accent and a "Kids" badge, no New & Hot tab, and no account, devices, sign-out or server settings.
- **Tablets.** More cards per row, wider gutters, the full logo, wide billboard with the overview, and two-pane
  title details (details left, episodes / More like this right) on screens 900 dp and wider. All orientations;
  iPad multitasking is supported.
- **Downloads** are not offered: the server has no download / offline-licence API yet (only
  `PUT /playback/progress` for syncing offline progress, and the plans' `downloadsEnabled` flag). The app shows no
  download buttons until it does.

### Project layout

```
apps/mobile
  app.config.ts            white-label Expo config (brand, server, plugins)
  brands/<brand>/          brand.json (names, ids, colours, icon paths) + index.ts (in-app logo images)
  eas.json                 EAS Build / Submit profiles
  metro.config.js          monorepo Metro config, `@brand` alias
  scripts/generate-app-assets.mjs   renders the default icons / splash / logos into packages/design-tokens/assets/app
  src/app/                 expo-router routes (see below)
  src/features/            catalog cards & rows, title episodes, profiles
  src/player/              expo-video PlayerAdapter, player controls, seek bar, tracks sheet, WebVTT subtitles
  src/lib/                 server address, client + session, settings, layout, routes, capabilities
  src/ui/                  theme (design tokens) and UI kit
  test/                    Vitest unit tests (pure logic, PlayerAdapter, controller + adapter)
```

Routes follow the URL contract of the web app, so links open the same thing everywhere (`viaucloudy://title/…`
in the app): `/` Home, `/new`, `/search?q=`, `/me`, `/title/{id}`, `/person/{id}`,
`/watch/{titleId}?episode={episodeId}&t={seconds}&from={path}` (`t=0` starts over; without `episode` the server
picks the episode to resume), `/profiles`, `/settings`, `/settings/devices`, `/settings/about`, `/sign-in`,
`/server`, `/no-membership`. Access is decided by expo-router guards in `src/app/_layout.tsx`
(signed out → sign in; no membership → notice; no profile → picker); a link opened while signed out or before a
profile is picked is followed afterwards, on top of Home (so "back" leads Home).

### Run it

```bash
pnpm install
# A server the phone can reach (demo data; HOST=0.0.0.0 exposes the public demo passwords on your network):
HOST=0.0.0.0 STACK_NAME=mobile SERVER_PORT=4205 WEB=0 scripts/dev-stack.sh up

cd apps/mobile
EXPO_PUBLIC_SERVER_URL=http://<your-computer-ip>:4205 pnpm start     # Metro for a development build
pnpm android | pnpm ios          # build and install a development build locally (Android Studio / Xcode)
```

expo-video, expo-secure-store, Picture in Picture and AirPlay need a **development build** (`expo-dev-client`
is installed): build one with `eas build --profile development` (device) or `--profile development-simulator`
(iOS Simulator), or locally with `pnpm android` / `pnpm ios`. Without `EXPO_PUBLIC_SERVER_URL` the app asks for the
server address on first launch.

**Browser preview** (`pnpm web`, or `pnpm export:web` and serve `dist-web`): useful for UI work and automated
checks. The browser needs the API on the same origin (serve `dist-web` behind a proxy that sends `/api/*` to the
server) or the server must allow the origin (`CORS_ORIGINS=http://localhost:8081`). The web player is a plain
`<video>`: it plays what the browser decodes and HLS only where the browser has it natively (Safari, recent
Chrome versions).

### Checks

```bash
pnpm --filter @viaucloudy/mobile typecheck        # tsc --noEmit
pnpm --filter @viaucloudy/mobile test             # Vitest: server address, quality caps, routes / links, layout,
                                                  # legal Markdown, WebVTT, PlayerAdapter + PlaybackController
cd apps/mobile
npx expo export --platform android --output-dir dist-android   # JS bundles build without native SDKs
npx expo export --platform ios --output-dir dist-ios
npx expo-doctor@latest            # two checks need Expo's online services (config schema, React Native Directory)
npx expo install --check          # native modules match the installed Expo SDK
```

### White-label builds

Everything that names or colours the app comes from `brands/$APP_BRAND/` (default `viaucloudy`):

1. Copy `brands/viaucloudy` to `brands/<your-brand>` (lowercase letters, digits, dashes).
2. Edit `brand.json`:

   | Field | Use |
   |---|---|
   | `name`, `slug`, `scheme` | App name on the home screen and in the stores, EAS project slug, deep-link scheme |
   | `ios.bundleIdentifier`, `ios.appleTeamId` | iOS bundle id (must be yours in App Store Connect) and team |
   | `android.package` | Android application id (Play Console) |
   | `colors` | `background` (splash + app), `primary`, `primaryFill` (fills behind white labels: keep ≥ 4.5:1 with white), `secondary` (gradient), `adaptiveIconBackground` |
   | `assets` | Paths, relative to the brand folder: `icon` (1024 × 1024 PNG, no transparency), `adaptiveForeground` / `adaptiveBackground` / `adaptiveMonochrome` (1024 × 1024, logo inside the central 66 %), `splash` (square, transparent), `favicon` (web) |
   | `server.url` | Optional server to bake in (`EXPO_PUBLIC_SERVER_URL` overrides it); null asks on first launch |
   | `server.allowCleartextHttp` | Android: allow `http://` servers (a NAS on the home network). Set false for an https-only build (recommended for a brand whose server is only reached over the internet) |
   | `links.support` | Optional help page shown in About (never a purchase page) |

3. Put the in-app logo PNGs in the brand folder and point `index.ts` at them (`logo` horizontal, for dark
   backgrounds, with its aspect ratio; `mark` square). Metro resolves `import … from '@brand'` to
   `brands/$APP_BRAND/index.ts`, so only that brand's images are bundled.
4. Build with `APP_BRAND=<your-brand>` (set it in the `env` of the `eas.json` profiles, or on the command line).

The ViauCloudy defaults are rendered from the shared SVG sources in `packages/design-tokens/assets`
(`pnpm --filter @viaucloudy/mobile brand:assets` writes `packages/design-tokens/assets/app/`).

`EXPO_PUBLIC_SERVER_URL` bakes the server into the build (`https://watch.example.com`; a pasted `/api/v1` is
removed); such builds have no "Change server". iOS allows plain `http://` only to local-network addresses
(`NSAllowsLocalNetworking`); servers reached over the internet must use https (Cloudflare Tunnel or Caddy with a
certificate, see [deploy/README.md](../deploy/README.md)).

### Build and submit with EAS

```bash
npm install -g eas-cli
cd apps/mobile
eas login
eas init                                   # creates the EAS project; export its id as EAS_PROJECT_ID
eas build --profile preview --platform android            # installable APK for testers
eas build --profile production --platform all             # store builds (AAB / IPA), version code auto-incremented
eas submit --profile production --platform ios            # App Store Connect (TestFlight)
eas submit --profile production --platform android        # Play Console, internal track as a draft
```

- Profiles (`eas.json`): `development` (dev client, internal distribution, APK), `development-simulator`,
  `preview` (internal distribution, APK) and `production` (store builds, `autoIncrement`). Each sets
  `APP_BRAND`; add `EXPO_PUBLIC_SERVER_URL` / `EAS_PROJECT_ID` / `EAS_OWNER` to a profile's `env` or as EAS
  environment variables.
- EAS uploads the whole pnpm monorepo (the app uses the workspace packages and the shared assets) and installs
  with pnpm; the app version is `apps/mobile/package.json` `version`, build numbers are managed remotely
  (`appVersionSource: remote`).
- Credentials: let EAS manage the iOS distribution certificate / provisioning profile and the Android upload
  keystore, or upload your own (`eas credentials`). For `eas submit` to Google Play create a service-account key
  and pass it with `--key` or `serviceAccountKeyPath` (never commit it; `apps/mobile/.gitignore` ignores the usual
  credential files). For iOS add `ascAppId` (App Store Connect app id) to `submit.production.ios` or answer the
  prompt.
- The native projects are generated at build time (continuous native generation): `ios/` and `android/` are not
  committed. `npx expo prebuild` creates them locally if you want to inspect them.

### Store rules (reader app)

ViauCloudy sells memberships on the operator's website (Stripe). The apps follow the **reader app** model: they
let existing members sign in and watch, and never sell anything.

- **No in-app purchase, no prices, no plan comparison, no buttons or links to buy**, and no wording that asks
  people to subscribe — on iOS and Android alike. Accounts are created and paid for on the website; the app has no
  sign-up. A signed-in account without a membership sees a neutral notice. Links the app does open are the
  password reset page, the operator's Terms / Privacy Policy and an optional help page.
- **Apple (App Store Review Guidelines 3.1.3(a) "Reader" apps):** video subscription apps may let users access
  previously purchased content without in-app purchase. Do not add an external purchase link unless you apply
  for and implement the External Link Account Entitlement. Give App Review a demo account with an active
  membership in "App Review Information" and say that memberships are managed outside the app. Account deletion:
  apps that create accounts must offer deletion in the app; this app creates none — mention in the review notes
  where members delete their account (website / operator).
- **Google Play (Payments policy):** the app must not lead users to a payment method other than Google Play
  Billing for digital content; consumption-only apps that sell nothing in the app are fine. Fill in the Data
  safety form (email address, device name, viewing activity; no analytics or crash-reporting SDKs are included)
  and give an account deletion URL (the operator's website or contact address).
- **Content and metadata.** You need distribution rights for every title in every country you publish to; TMDB
  and TheTVDB require attribution (About screen) and commercial licences for commercial use. Set the age
  ratings questionnaire (IARC / App Store) to the most mature content on your server.
- **Privacy & export compliance:** HTTPS only uses standard encryption (`ITSAppUsesNonExemptEncryption = false`
  is set); the iOS local-network prompt explains why the app talks to the local network.

### Accessibility

All controls have accessible names and roles (buttons, tabs, radio groups, the adjustable seek bar with ±10 s
actions for VoiceOver / TalkBack), touch targets are at least 44 pt, text uses the design-token colours that meet
WCAG AA on every surface and scales with the system font size (capped at 160 %), the skeleton animation respects
"Reduce motion", and the browser preview shows focus rings for keyboard use.

## TV app (`apps/tv`)

### What it does

The 10-foot app for **Android TV / Google TV**, **Amazon Fire TV** and **Apple TV**, operated entirely with the
remote (D-pad, Select, Back / Menu, Play-Pause). It is designed at 1920 × 1080 (every size goes through `u()` in
`src/ui/theme.ts`: Apple TV lays out at 1920 × 1080 points, Android TV at 960 × 540 dp) inside the TV safe area of
`tv.safeAreaX` / `tv.safeAreaY`, with the `tv.focusScale` zoom and the `focusRing` outline from the design tokens.

- **First launch** without a server baked into the build: "Connect to your server", typed with the on-screen
  keyboard (`https://`, `.local`, `:8080` shortcut keys). The address is checked against `GET /system/info`
  (https; http as well only for a home-network address such as a NAS, see
  [Shared rules](#shared-rules-of-the-apps)). An explicit `http://` address on a public name asks first and then
  shows a **Not secure** badge on the sign-in screens and in Settings → This TV.
- **Sign in with a code** (default): the activation address (`activationUrl` from `/system/info`, i.e.
  `PUBLIC_URL/activate`), the code in large tiles and a QR code of `verificationUrlComplete` (opens the page with
  the code filled in). `DeviceCodeSignIn` (app-core) polls at the server's interval and backs off on `slow_down`;
  an expired code is replaced automatically three times, then "Get a new code"; a declined code says so.
  **Sign in with email** is the secondary path, typed with the on-screen keyboard (Shift, and a two-page symbols
  layer with Space for passwords, so every printable character can be typed; show / hide password).
- **Who's watching?**: profile tiles, PIN pad for locked profiles (wrong PIN shakes and clears, rate limits are
  explained), Kids badge. Profiles are added and edited on the website.
- **Browse** (Home, Shows, Movies): a navigation rail on the left (icons; expands with labels on focus; entering
  it always lands on the current section), the billboard (Play / Resume with progress, More info, My List), and
  rows of `GET /catalog/home?type=`. The hero follows focus: while browsing the rows it shows the focused title's
  art, details and synopsis; the focused row moves up under the hero and the focused card to the row's left edge.
  Top 10 rows show their ranks; Continue Watching cards show progress and resume directly (hold Select for the
  title page); hold Select on any other card (rows, My List, search results, a person's titles) to add it to /
  remove it from My List. Rows load more cards as focus nears their end.
- **Title page**: logo / title, rating, year, length, best quality, audio and subtitle languages, synopsis,
  credits; Play / Resume, Start over, Episodes (moves focus to the episode Play continues), My List and Rate (Not
  for me / I like this / Love this!); seasons (the page opens on the season Play continues; focusing a season
  loads it) and episode cards (still, synopsis, runtime, progress, "Coming Dec 3" for announced episodes), More
  like this, and Cast & crew (person pages).
- **Search**: keyboard grid on the left, results as you type on the right (debounced `GET /search`), people,
  suggestions; popular titles before anything is typed. **My List** grid. **Settings**: profile (switch profile,
  autoplay next episode), account (membership summary, sign out), this TV (device name, platform, version,
  server, change server), About (versions, operator, Terms / Privacy addresses, TMDB and TheTVDB attribution).
- **Kids profiles**: a smaller rail (Search, Home, My List, Settings), the server's kid-focused rows, and no
  sign-out / change-server (Settings shows Profile and About only).
- **Player** (expo-video, `PlayerAdapter` in `src/player/expoVideoAdapter.ts`, `PlaybackController` via
  `usePlayback`): HLS and direct play, heartbeats, resume. Controls hidden: Select or Play-Pause toggles, Left /
  Right seek (10 s steps that grow to 20, 30, 60 and 120 s while pressed repeatedly; the jump happens once the
  presses stop, with a "+1:30" preview), Up / Down show the controls. Controls shown: timeline (Left / Right
  seek), ±10 s, play / pause, Audio & subtitles and Quality panels, Next episode. Audio, quality (the title's own
  qualities up to the plan's) and image subtitles switch through `POST /playback/{id}/switch`; text subtitles are
  the server's WebVTT side-loads, which the app draws itself over the video (`src/player/webvtt.ts`,
  `features/player/Subtitles.tsx`: expo-video takes no external text tracks), so the profile's preferred
  subtitles show from the start and switching them never reloads the stream.
  Skip intro / Skip credits and the next-episode countdown (Play now / Watch credits) take focus when they appear.
  Back closes a panel, then hides the controls, then leaves (the final position is saved). Errors (screens in use
  with who is watching — Try again once another screen stopped —, membership, unsupported media, network) offer
  Try again / Back.
- **Capabilities** (`src/lib/playbackEnv.ts`): `buildCapabilities('android_tv' | 'fire_tv' | 'apple_tv')` from
  `src/lib/platform.ts` — Fire TV is recognised by its `AFT…` model names / Amazon manufacturer (Fire OS has no
  Google Play services; nothing in the app needs them). The UI resolution is not used as a cap (Android TV draws
  its UI at 1080p on 4K panels); the plan's quality cap and the viewer's choice in the Quality panel apply.

### Project layout

```
apps/tv
  app.config.ts            white-label Expo config (brand.json, EXPO_PUBLIC_SERVER_URL, @react-native-tvos/config-tv)
  brands/<brand>/          brand.json, index.ts (in-app logo), assets/ (TV launcher art, generated)
  scripts/generate-tv-assets.mjs   renders the default brand's TV art from packages/design-tokens/assets
  src/app/                 expo-router routes: index (gate), sign-in, sign-in/email, profiles, no-plan,
                           (browse)/{home,shows,movies,search,my-list,settings}, title/[id], person/[id], watch/[titleId]
  src/features/            screens: auth, shell (session gate, nav rail), browse, title, search, settings, player, keyboard …
  src/tv/                  focus kit: Focusable, back/menu handling, focus memory, remote events, TV primitives
                           (+ *.web.* stand-ins and the D-pad engine of the browser preview)
  src/lib/                 server address, client + secure token storage, identity / platform, capabilities, gate
  src/ui/                  10-foot UI kit (theme, Text, Button, Artwork, Dialog, QR code, states …)
  test/                    Vitest: focus search + the preview's focus engine (jsdom), back stack, remote keys, keyboard,
                           seek, navigation, seasons, subtitles (WebVTT), quality, adapter + PlaybackController
```

### Focus and the remote

- Everything focusable is a `Focusable` (`src/tv/Focusable.tsx`): a Pressable that scales by `tv.focusScale`
  and draws the `focusRing` outline around (not inside) its content box, so cards and buttons that clip their
  content still show it; `hasTVPreferredFocus` picks the initial focus of each screen (and focus returns to Rate
  after rating, to the card that replaced one removed from My List, to the keyboard's layer key after "123").
- **Row memory**: every row, grid, keyboard and button group is a `TVFocusGuideView autoFocus`, so focus comes
  back to the card that was focused last when moving up / down between rows. Rows and the button rows of the
  billboard and title page `trapFocusRight` (focus never drops diagonally out of the end of a row); the billboard
  buttons `trapFocusUp`. The nav rail uses `destinations` (always the current section) and traps Up / Down /
  Left: with labels expanded it overlaps the content, and react-native-tvos searches a trapping guide's own
  children first, so Up / Down move between sections and Left never reaches cards scrolled off to the left.
- **Coming back to a screen** (Back from a title page or the player): `FocusMemoryScope` gives focus back to the
  element that had it (`requestTVFocus`), instead of wherever the platform would put it.
- **Back / Menu** (`src/tv/back.tsx`): screens register handlers with `useBackHandler`; the innermost visible one
  runs first (a menu closes before the controls hide, before the player closes), then the navigator pops the
  screen. In browse sections Back goes to the rail, then to Home; Back on Home's rail leaves the app. On Apple TV
  the Menu key is only captured (`TVEventControl.enableTVMenuKey`) while there is somewhere to go back to, so
  Menu on the top level returns to the Apple TV home screen as tvOS expects.
- Remote buttons outside the focus engine (player seeking, Play-Pause, fast-forward / rewind) come from
  `useTVEventHandler` through `useRemote` (`src/tv/remote.ts`, key releases filtered). Long presses use
  `onLongPress` (hold Select; in the browser preview, hold Enter).
- Dialogs (PIN pad, confirmations, track panels) render in a `Modal` and trap focus on every side.

### Run it

```bash
pnpm install
# A server the TV can reach (demo data; HOST=0.0.0.0 exposes the public demo passwords on your network):
HOST=0.0.0.0 STACK_NAME=tv SERVER_PORT=4206 WEB=0 scripts/dev-stack.sh up

cd apps/tv
EXPO_PUBLIC_SERVER_URL=http://<your-computer-ip>:4206 pnpm start   # Metro (EXPO_TV=1 is set by the scripts)
pnpm android     # EXPO_TV=1 expo run:android — Android TV emulator ("Television" device in Android Studio) or a device
pnpm ios         # EXPO_TV=1 expo run:ios — Apple TV simulator (Xcode with the tvOS platform installed)
```

The app needs a native build (react-native-tvos does not run in Expo Go): `pnpm prebuild` generates `android/`
and `ios/` for the TV targets (they are not committed), `pnpm android` / `pnpm ios` build and install a debug
build that loads JavaScript from Metro. For a Fire TV or Android TV box on the network: enable *Developer options
→ ADB debugging* (Fire TV: *Settings → My Fire TV*), then `adb connect <tv-ip>:5555` and `pnpm android`.
Approve the sign-in code at `http://<your-computer-ip>:4206/activate` from a browser signed in to the web app (or
sign in with email).

**Browser preview** (`pnpm export:web`, serve `dist-web`): the same screens in a browser at 1920 × 1080 for UI
work and automated checks — arrow keys are the D-pad, Enter is Select, Space is Play-Pause, Escape / Backspace is
Back, and typing works in the on-screen keyboard fields. react-native-web has no TV focus engine, so
`src/tv/engine.web.ts` emulates one after react-native-tvos's Android rules: the nearest focusable in the pressed
direction; a focus guide with `autoFocus` / `destinations` that focus is not in counts as one target (its whole
frame) and resolves to its destinations, else the child focused last, else its first child; a `trapFocus*`
direction searches only inside the trapping guide; preferred focus; lost focus comes back next to where it was.
Holding Enter is a long press (auto-repeat never presses twice). It approximates the device engines; final focus
behaviour must be checked on devices. The page needs the API on the same origin (serve `dist-web` behind a proxy
that sends `/api/*` to the server) or `CORS_ORIGINS` on the server. The web player is a plain `<video>`: it plays
what the browser decodes and HLS only where the browser has it natively (current Chromium does); expo-video's web
player logs "play() request was interrupted" when a stream is replaced, which is harmless.

### Checks

```bash
pnpm --filter @viaucloudy/tv typecheck       # tsc --noEmit
pnpm --filter @viaucloudy/tv test            # Vitest: focus search + preview engine, back stack, remote keys, keyboard, seek, gate, links, seasons, subtitles, adapter + PlaybackController
cd apps/tv
EXPO_TV=1 npx expo export --platform android --output-dir dist-android   # JS bundles build without native SDKs
EXPO_TV=1 npx expo export --platform ios --output-dir dist-ios
EXPO_TV=1 npx expo prebuild --no-install --clean     # optional: check the generated TV projects, then delete ios/ android/
```

### White-label builds

As for the phone app, everything that names or colours the app comes from `brands/$APP_BRAND/brand.json`
(default `viaucloudy`), and `EXPO_PUBLIC_SERVER_URL` bakes the server in (no "Change server" then):

| Field | Use |
|---|---|
| `name`, `slug`, `scheme` | App name on the launcher and in the stores, EAS project slug, deep-link scheme |
| `ios.bundleIdentifier`, `ios.appleTeamId` | tvOS bundle id and team. Use the iOS app's bundle id instead to sell both as one App Store record (universal purchase) |
| `android.package` | Application id for Google Play (TV) and the Amazon Appstore |
| `colors` | `background`, `primary`, `primaryFill` (fills behind white labels, ≥ 4.5:1 with white), `secondary`, `focusRing` (≥ 3:1 on every surface) |
| `assets.icon`, `assets.splash` | Store icon (1024 × 1024, opaque) and splash mark (transparent) |
| `assets.androidTvBanner` | Android TV launcher banner, **320 × 180** (xhdpi), must show the app name |
| `assets.androidTvIcon` | Android TV launcher icon (square) |
| `assets.appleTv.*` | Layered app icon — `iconBack` / `iconFront` at 1280 × 768, `iconSmallBack` / `iconSmallFront` at 400 × 240, `iconSmall2xBack` / `iconSmall2xFront` at 800 × 480 (back opaque, front transparent; tvOS shifts the layers for the focus parallax) — and Top Shelf `topShelf` 1920 × 720, `topShelf2x` 3840 × 1440, `topShelfWide` 2320 × 720, `topShelfWide2x` 4640 × 1440 |
| `server.url`, `server.allowCleartextHttp` | Optional baked-in server; allow `http://` servers on Android |
| `links.support` | Optional help page shown in About (never a purchase page) |

`brands/<brand>/index.ts` points at the in-app logo (`logo`, horizontal for dark backgrounds, with its aspect
ratio) and `mark`. The ViauCloudy defaults (plus the Fire TV store art below) are rendered from the shared SVGs by
`pnpm --filter @viaucloudy/tv brand:assets` into `brands/viaucloudy/assets/`. Image sizes must match exactly:
Xcode only checks the bottom layer of a tvOS icon.

### Build and distribute with EAS

The `eas.json` profiles set `EXPO_TV=1`, which makes `@react-native-tvos/config-tv` generate TV projects:
Android gets the `LEANBACK_LAUNCHER` intent, the banner, `android.software.leanback` and a touchscreen that is not
required; iOS builds the **tvOS** target (`SDKROOT = appletvos`, deployment target 16.4 for the Expo SDK 58
modules) with the layered icon and Top Shelf brand assets.

```bash
npm install -g eas-cli
cd apps/tv
eas login && eas init                                   # creates the EAS project; export its id as EAS_PROJECT_ID
eas build --profile preview --platform android          # APK for Android TV / Fire TV testers (sideload)
eas build --profile production --platform android       # AAB for Google Play (Android TV)
eas build --profile production-amazon --platform android   # APK for the Amazon Appstore (Fire TV)
eas build --profile production --platform ios           # tvOS build for TestFlight / the App Store
eas submit --profile production --platform ios          # upload to App Store Connect (TestFlight)
eas submit --profile production --platform android      # Google Play, internal track as a draft
```

- **Android TV / Google TV (Google Play):** in the Play Console add the *Android TV* form factor, upload TV
  screenshots (1920 × 1080) and the banner, and opt in to TV distribution; Google reviews TV apps against the TV
  app quality guidelines (D-pad navigation everywhere, no touch-only UI, banner, leanback launcher — all covered).
  The build declares leanback and touchscreen as not required; a TV-only listing can set
  `androidTVRequired: true` on the `@react-native-tvos/config-tv` plugin in `app.config.ts`.
- **Fire TV:** sideload for testing with `adb connect <fire-tv-ip>:5555 && adb install -r <file>.apk` (*Developer
  options → ADB debugging* and *Apps from unknown sources*). For the **Amazon Appstore**, upload the APK of the
  `production-amazon` profile in the Amazon developer console, mark it as Fire TV compatible, and add the Fire TV
  art there — the launcher uses the store listing, not the APK: `firetv-icon-1280x720.png` and
  `firetv-background-1920x1080.png` from `brands/<brand>/assets/`, plus screenshots at 1920 × 1080. The app uses
  no Google Play services, Firebase or Play Integrity, so the same APK runs on Fire OS.
- **Apple TV (TestFlight / App Store):** the App Store Connect record needs the **tvOS** platform (a separate app,
  or the iOS app's record when the bundle id is shared). After `eas submit`, add testers in TestFlight; the
  build runs on Apple TV through the TestFlight app. Review notes: a demo account with an active membership, and
  that memberships are managed outside the app.
- Credentials, versioning (`appVersionSource: remote`, `autoIncrement`) and the monorepo upload work as for the
  phone app (see above). `ios/` and `android/` are generated at build time and not committed.

### Sessions and secure storage

The refresh token (90-day sliding session for TV platforms) is stored per server URL (scheme included) with
expo-secure-store: the
tvOS keychain on Apple TV, the Android Keystore on Android TV / Fire TV. Some TV boxes ship a broken Keystore
(`isAvailableAsync()` false, or key generation throwing): `src/lib/tokenStorage.ts` probes once and then falls
back to the app's private AsyncStorage (still sandboxed to the app, not hardware-backed). The browser preview
keeps the session in localStorage. Signing out ("Sign out of this TV") revokes the session on the server and
clears the stored token.

### Store rules and accessibility

The TV app follows the same **reader app** rules as the phone app (see "Store rules" above): no sign-up, no
prices, no purchase links or wording; an account without a membership sees a neutral notice with Check again,
Switch profile and Sign out. All focusable elements have accessible names and roles (VoiceOver on tvOS, TalkBack
on Android TV), text uses the AA design-token colours at 10-foot sizes (body 27 px, titles 33 px at 1920 × 1080),
and focus is shown by the white "lift" state, the outline ring and the zoom together, never by colour alone.

### What was verified and what needs a device

Verified in this repository: TypeScript, the unit tests, `EXPO_TV=1 expo export` for Android and iOS (Hermes
bundles), `EXPO_TV=1 expo prebuild` (Android TV manifest + banner, tvOS target + brand assets), and the browser
preview at 1920 × 1080 driven with arrow keys / Enter / Escape against a live demo server (about 150 scripted
checks: server address with a wrong then a right address, code sign-in approved and declined from another
session, email sign-in with a wrong password and the second symbols page, PIN profile with a wrong PIN, Kids rail /
rows / settings / search, Home rows and row memory, rail traps, Back on rails, title page actions and rating,
seasons opening on the season Play continues, Episodes, upcoming episodes, person pages, search as you type,
long press on cards (My List), My List removal, Settings, profile switching, sign-out, no-membership notice,
screens in use with Try again, server unreachable with Try again, and the player: direct play and HLS, preferred
side-loaded subtitles, subtitles off / on, a quality switch, seek preview, Select / Back handling, heartbeats and
stop, skip intro and the next-episode card).
Needs real devices (no emulators were available): the native focus engines (`TVFocusGuideView` memory, traps and
destinations, `requestTVFocus` after Back — the preview follows react-native-tvos's Android rules, tvOS may
differ), the Siri Remote touch surface, Menu-key capture on tvOS, expo-video playback and switching on ExoPlayer /
AVPlayer (HLS, 4K, Dolby audio passthrough), secure-store on Fire OS, and the launcher art on each platform.

## Samsung Tizen & LG webOS app (`apps/tv-web`)

### What it does

The 10-foot app for **Samsung Smart TVs (Tizen 5.5+, 2020 models on)** and **LG TVs (webOS 5+, 2020 models on)**,
a Vite + React web app operated entirely with the remote. Same screens and behaviour as the Android TV / Apple TV app
(above), built for the TV web engines:

- **First launch** without a server baked into the build (`VITE_SERVER_URL`): "Connect to your server", typed with
  the on-screen keyboard (`https://`, `.local`, `:8080` keys) or a USB / Bluetooth keyboard, checked against
  `GET /system/info` (https; http as well only for a home-network address, see
  [Shared rules](#shared-rules-of-the-apps)). "Change server" (sign-in screen, Settings → This TV) opens it again
  with "Back to <server>" (Back returns there, still signed in: the session stays stored under that exact server URL
  and is never sent to another address); Back on the very first launch asks to leave the app.
- **Sign in with a code** (activation address, the code in large tiles, a QR code of `verificationUrlComplete`;
  expired codes are replaced three times, then "Get a new code"; declined codes say so) or **with email** (on-screen
  keyboard with a password layer, show / hide password).
- **Who's watching?** with PIN pad (the remote's number keys work too; wrong PIN shakes and clears) and Kids badge;
  **no-membership** notice (Check again, Switch profile, Sign out — reader-app rules: no prices, no purchase links).
- **Browse** (Home, Shows, Movies) with the navigation rail (icons, expanding with labels while focused; entering it
  lands on the current section), the billboard (Play / Resume, More info, My List) and the rows of
  `GET /catalog/home`: the hero follows focus (art, details, synopsis of the focused card), the focused row moves up
  under it and the focused card sits at the row's left edge; rows remember their card and load more as focus nears
  their end. Top 10 ranks, Continue Watching progress (OK resumes, hold OK opens the title page), hold OK on any other
  card for My List.
- **Title page**: logo, meta, best quality, audio / subtitle languages, synopsis, credits; Play / Resume, Start over,
  Episodes, My List, Rate (Not for me / I like this / Love this!); season tabs (opens on the season Play continues),
  episode cards with progress and "Coming Dec 3" for announced episodes, More like this, Cast & crew → person pages.
- **Search** with the on-screen keyboard (results as you type, suggestions, people; popular titles before typing),
  **My List** grid, **Settings** (Profile: switch, autoplay next episode; Account: membership summary, sign out of this
  TV; This TV: device, platform, version, server, built-in player; About: operator, Terms / Privacy (readable on the
  TV when the operator wrote them), TMDB / TheTVDB attribution). **Kids profiles**: smaller rail (Search, Home, My List,
  Settings), kid-focused rows, Settings with Profile and About only.
- **Player**: app-core's `PlaybackController` (heartbeats every 10 s and on pause / seek / hide, resume points, stream
  limits with who is watching, server stop instructions) driving a `<video>` adapter (`src/player/adapter.ts`, modelled
  on the web player's adapter). Controls hidden: OK / Play-Pause toggle, Left / Right and Fast-forward / Rewind seek
  (10 s steps growing to 20, 30, 60, 120 s while pressed repeatedly; the jump happens once the presses stop, with a
  "+1:30" preview), Up / Down show the controls. Controls shown: timeline, ±10 s, Play / Pause, Audio & subtitles,
  Quality (the title's qualities up to the plan's), Next episode. Skip intro / Skip credits and the up-next card (Play
  now / Watch credits, autoplay countdown) take focus when they appear. Back closes a panel, hides the controls, then
  leaves (saving the position); Stop leaves too. Errors offer Try again / Back.

### Project layout

```
apps/tv-web
  index.html                classic-script shell (boot splash; <!--tizen-webapis--> placeholder for the Tizen package)
  vite.config.ts            1920 × 1080 app, Chromium 68 target, one IIFE bundle, relative paths (see "file://")
  tizen/config.xml, icon.png    Samsung widget configuration (ids, required_version 5.5, privileges, profile tv-samsung)
  webos/appinfo.json, *.png     LG app description (disableBackHistoryAPI) + icon 80, largeIcon 130, splash 1920 × 1080
  scripts/                  generate-assets.mjs (icons from packages/design-tokens/assets), package-tizen.mjs, package-webos.mjs
  src/platform/             runtime detection, remote keys, Tizen key registration, spatial navigation, storage
  src/app/                  App (stage, server / client providers, session gate, Back fallback, exit prompt), routes
  src/lib/                  router (screen stack + memory), remote key dispatcher, server address, client, capabilities
  src/focus/                Focusable / FocusGroup (norigin-spatial-navigation), ScrollArea, ScrollRow
  src/features/             server, auth, profiles, shell (rail), browse, title, person, search, settings, player, keyboard
  src/player/               TV PlayerAdapter, hls.js attacher, WebVTT, seek, quality, errors
  src/ui/                   Button, Artwork, Dialog, Toast, QR code, states
  test/                     Vitest: keys / runtime, router / gate, logic, adapter + PlaybackController, focus flows (jsdom),
                            regressions (live-server findings: rows, Back, player / My List focus, server screen)
```

### Remote keys and focus

| Key | Tizen | webOS | Browser preview | Action |
|---|---|---|---|---|
| Arrows / OK | 37–40 / 13 | 37–40 / 13 | arrow keys / Enter | spatial navigation |
| Back | 10009 | 461 | Escape, Backspace | close / hide / previous screen |
| Play / Pause / Play-Pause | 415 / 19 / 10252 | 415 / 19 | MediaPlay…, Space | player |
| Stop / FF / Rewind | 413 / 417 / 412 | 413 / 417 / 412 | MediaStop… | leave / seek |
| 0–9 | 48–57 | 48–57 | digits | PIN pad |

- **Tizen** delivers media and number keys only after `tizen.tvinputdevice.registerKey()` (done at start, privilege
  `http://tizen.org/privilege/tv.inputdevice`); Return (10009) always arrives; Exit (10182) is handled by the TV.
- **webOS** delivers Back (461) to the app only with `"disableBackHistoryAPI": true` in appinfo.json (set). On the
  first screen (the first-run server screen, sign-in, Home, the profile choice after signing in, the membership
  notice) Back opens "Leave ViauCloudy?", whose Exit calls `PalmSystem.platformBack()` (webOS) or
  `tizen.application.getCurrentApplication().exit()` (Tizen) — Samsung and LG both require Back on the first screen to
  exit or ask.
- One capture-phase `keydown` listener (`src/lib/remote.ts`) offers keys to the registered handlers (dialogs before
  panels before screens, a fallback last: previous screen → Home → exit prompt); arrows and OK go to
  **norigin-spatial-navigation** (`@noriginmedia/norigin-spatial-navigation` 3.x) unless a handler takes them (the
  player while its controls are hidden). Held OK auto-repeat never presses twice; holding OK 0.6 s is a long press.
- Focus is measured with `getBoundingClientRect` (rows slide with transforms; the stage is scaled), mirrored into DOM
  focus for screen readers (`preventScroll`), shown by the white lift, the ring and the zoom. Rows and groups remember
  their last focused child; the rail always opens on the current section; dialogs keep focus inside; every screen
  gets back the focus it had when the viewer returns (Back from a title lands on the card that opened it). Error
  states focus Try again and hand focus to the content once it loads; a card removed from My List leaves focus on the
  card that takes its place; if nothing has focus, the first arrow press lands on the rail. In the player, hiding the
  controls while Skip intro / Up next shows gives focus back to that button.
- The LG Magic Remote pointer works too: hovering focuses, clicking presses.

### Server address, CORS and sessions

Installed TV apps load `index.html` from `file://` (the widget folder on Tizen, the app folder on webOS), so:

- **The server URL is always absolute** — `VITE_SERVER_URL` at build time, or the first-run screen.
- **Token mode**: there are no cookies for `file://` pages (webOS keeps none for packaged apps), so the refresh token
  is kept in localStorage per server URL (`createLocalStorageTokenStorage`, key `viaucloudy.session.<server>` with the
  scheme in `<server>`, e.g. `viaucloudy.session.https_watch.example.com`; Tizen and
  webOS persist it per app) and the access token is sent as a bearer header. Sessions are the 90-day TV sessions
  (`platform: tizen | webos`); "Sign out of this TV" revokes it.
- **CORS**: requests from the installed apps carry **`Origin: null`** (file:// documents have an opaque origin; some
  Tizen firmware sends **`Origin: file://`** instead). The server answers CORS only for the origins in `CORS_ORIGINS`:

  ```
  CORS_ORIGINS=null,file://                       # Samsung / LG apps
  CORS_ORIGINS=null,file://,http://localhost:5207 # … plus the browser preview during development
  ```

  `null` is also the origin of sandboxed frames and local files: allowing it lets such pages call the API with
  credentials they hold themselves — never a viewer's (TV tokens stay in the TV's storage; the web app's refresh
  cookie is `SameSite=Lax` and only honoured with `X-Client: web`). Without these entries the TV shows "No ViauCloudy
  server answered there". Images and direct-play video load without CORS; hls.js fetches playlists and segments, so
  it needs them.

  The server's CORS registration (`apps/server/src/app.ts`) allows `GET, HEAD, POST, PUT, PATCH, DELETE` for these
  origins — the TV apps write too (My List, ratings, the autoplay setting); `@fastify/cors` alone would allow only
  GET / HEAD / POST, and those requests failed from `file://` with "couldn't be updated" (fixed). It also exposes
  `Retry-After` (not a CORS-safelisted header), so a 429 on the TV says how long to wait. Both are covered by
  `apps/server/src/plugins/cors.test.ts`.
- The build has **no ES modules** (Chromium refuses module scripts from `file://`): one classic IIFE bundle, loaded
  with `<script defer>`, no `crossorigin` attributes, every asset path relative (`base: './'`).

### Playback on the TVs

- **Capabilities** (`src/lib/capabilities.ts`): app-core's TV profiles (`PLATFORM_CAPABILITIES.tizen` / `.webos`: 4K
  HEVC / VP9, HDR10 (+ HDR10+ on Samsung, Dolby Vision on LG), AC-3 / E-AC-3, MKV direct play) merged with what the
  engine reports (`detectWebCapabilities({ platform })`), capped to 1080p on Full HD panels (Tizen
  `webapis.productinfo.isUdPanelSupported()` — the Tizen package loads `$WEBAPIS/webapis/webapis.js` — and webOS
  `deviceInfo.uhd`). The browser preview uses what the browser decodes.
- **Direct play** uses the TV's own decoder (`<video src>`). **HLS** plays through **hls.js** (light build, bundled)
  over the engine's Media Source Extensions, with error recovery and modest buffers for TV memory; where MSE cannot
  play H.264 the TV's built-in HLS player is used. Settings → This TV → "Use the TV's built-in video player" forces the
  built-in player (for a model whose MSE misbehaves).
- **Subtitles**: text tracks are the server's WebVTT side-loads, fetched, parsed and drawn by the app at a 10-foot
  size (TV engines render `<track>` cues small, and a cross-origin `<track>` would need a CORS-mode `<video>`); image
  subtitles are burned in by the server. Audio and quality switch through `POST /playback/{id}/switch`.

### Run it (browser preview)

```bash
pnpm install
CORS_ORIGINS=http://localhost:5207,http://127.0.0.1:5207,null,file:// \
  STACK_NAME=tvweb SERVER_PORT=4207 WEB=0 scripts/dev-stack.sh up     # demo server (CORS for the preview and the TVs)
cd apps/tv-web
pnpm dev                                   # http://127.0.0.1:5207 — enter http://localhost:4207 as the server
TV_API_PROXY=http://localhost:4207 pnpm dev # optional: same-origin API through Vite (enter http://127.0.0.1:5207)
VITE_SERVER_URL=http://localhost:4207 pnpm dev   # bake the server in (no first-run screen, no "Change server")
```

Arrow keys are the D-pad, Enter is OK (hold it for a long press), Escape / Backspace is Back, Space is Play-Pause;
typing works in the keyboard fields. Approve the sign-in code at `<PUBLIC_URL>/activate` (the web app), or with the
API: `POST /api/v1/auth/device-code/approve {"userCode": "...", "approve": true}` as a signed-in user. To reach the
dev server from a TV on your network, start the stack and Vite with `HOST=0.0.0.0`.

### Build and package

```bash
pnpm --filter @viaucloudy/tv-web build            # tsc + vite build → dist/
VITE_SERVER_URL=https://watch.example.com pnpm --filter @viaucloudy/tv-web package:tizen
VITE_SERVER_URL=https://watch.example.com pnpm --filter @viaucloudy/tv-web package:webos
```

- `package:tizen` builds, stages `dist-tizen/widget/` (the build, `tizen/config.xml` with package.json's version, the
  512 × 423 icon, the `webapis.js` loader) and writes an **unsigned** `dist-tizen/ViauCloudy-<version>-unsigned.wgt`,
  then prints the signing step: `tizen package -t wgt -s <profile> -- dist-tizen/widget`.
- `package:webos` builds, stages `dist-webos/app/` (the build, `appinfo.json`, icons, splash) and runs `ares-package`
  from `@webos-tools/cli` (a dev dependency) → `dist-webos/app.viaucloudy.tv_<version>_all.ipk`.
- `--no-build` packages the existing `dist/`. `pnpm --filter @viaucloudy/tv-web exec node scripts/generate-assets.mjs`
  re-renders the icons and splash from `packages/design-tokens/assets`.
- White label: change the ids (`tizen/config.xml`: `id`, `tizen:application` id and the 10-character package id;
  `webos/appinfo.json`: `id`, `vendor`, `title`), the icons, and bake your server URL in.

#### Samsung (Tizen): developer install

1. Install **Tizen Studio** with the TV extensions (Package Manager → *Extension SDK* → *TV Extensions* and *Samsung
   Certificate Extension*); the `tizen` and `sdb` CLIs are in `tizen-studio/tools/ide/bin` and `tools/`.
2. On the TV: *Apps*, then press **1 2 3 4 5** on the remote → *Developer mode* **On**, enter this computer's IP,
   restart the TV.
3. `sdb connect <tv-ip>` (or Device Manager → *Remote Device Manager*); `sdb devices` shows the device name.
4. Certificate Manager → new **Samsung** certificate profile (TV, signed in with a Samsung account); the distributor
   certificate must list the TV's DUID (read from the connected device) for developer installs.
5. `pnpm package:tizen`, then `tizen package -t wgt -s <profile> -- dist-tizen/widget`,
   `tizen install -n ViauCloudy.wgt -t <device-name> -- dist-tizen/widget`, `tizen run -p VCloudyTV1.ViauCloudy -t <device-name>`.
   Debug with Tizen Studio's *Run As → Tizen Web Application* in debug mode (Web Inspector).

#### Samsung Seller Office (store)

Register as a seller at Samsung Apps TV Seller Office (TV app distribution needs a partnership / seller account
approved by Samsung), create a **TV application**, and upload the `.wgt` signed with your Samsung certificate profile
(public / partner privilege level as Samsung assigns), plus the 512 × 423 icon, 1920 × 1080 screenshots, descriptions,
age rating, countries and supported model years (2020+ for this build). Samsung's certification runs the app on its
TVs (Return / Exit key behaviour, launch time, playback, no dead ends; a demo account with an active membership goes
in the test notes). Keep the reader-app rules (no purchase flow on the TV).

#### LG (webOS): developer install

1. Install the **webOS TV CLI** (`@webos-tools/cli` is a dev dependency of this app: `pnpm exec ares-…` in
   `apps/tv-web`, or `npm install -g @webos-tools/cli`).
2. On the TV: install **Developer Mode** from the LG Content Store, sign in with your LG developer account, turn
   *Dev Mode Status* on (the TV restarts) and *Key Server* on. The session lasts 1000 hours; extend it in the app.
3. `ares-setup-device -a tv -i "host=<tv-ip>" -i "port=9922" -i "username=prisoner"`, then
   `ares-novacom --device tv --getkey` with the passphrase shown in the Developer Mode app.
4. `pnpm package:webos`, `ares-install --device tv dist-webos/app.viaucloudy.tv_<version>_all.ipk`,
   `ares-launch --device tv app.viaucloudy.tv`; `ares-inspect --device tv --app app.viaucloudy.tv --open` opens the
   Web Inspector.

#### LG Seller Lounge (store)

Join the LG Seller Lounge (individual or company), register the app (webOS TV) — the app ID in `appinfo.json` must
match the one you reserve there — and upload the `.ipk` with the store icons, 1920 × 1080 screenshots, descriptions,
age rating and countries. LG's QA runs pre-test, function and content checks (Back key behaviour with
`disableBackHistoryAPI`, exit, playback); give a demo account with an active membership in the notes. `requiredACG`
is declared empty (the app calls no Luna services).

### Checks

```bash
pnpm --filter @viaucloudy/tv-web typecheck   # tsc --noEmit
pnpm --filter @viaucloudy/tv-web test        # Vitest: keys / runtime, router / gate, logic, adapter + controller, focus flows
pnpm --filter @viaucloudy/tv-web build       # tsc + vite build (Chromium 68 target; one classic script)
pnpm --filter @viaucloudy/tv-web package:tizen && pnpm --filter @viaucloudy/tv-web package:webos
```

### What was verified and what needs a TV

Verified here: TypeScript, 68 unit tests (remote key mapping and Tizen registration, runtime detection, router,
gate, Back fallback and deep links, seek / keyboard / WebVTT / quality logic, home rows, the TV `PlayerAdapter` alone
and driven by `PlaybackController`, player / My List / legal-text focus rules, spatial-navigation flows in jsdom: row
memory, rail entry, dialog trap + Back, long press, focus restore, error state → content, nothing focused → rail, the
first-run server screen's Back, the keyboard), the server's CORS preflight test, the build (syntax lowered to Chromium
68 — checked by parsing the bundle as ES2019 —, newer built-ins polyfilled, no flexbox `gap`), both packages (`.wgt`
zip, `ares-package` `.ipk`), and Playwright in Chromium at 1920 × 1080 (plus 1280 × 720, 1366 × 768 and 3840 × 2160)
driven only with the keyboard (arrows, Enter, Backspace / Escape, and the remotes' media key codes 415 / 19 / 10252 /
413 / 412 sent as `keyCode`s) against the demo server: server address (wrong, then right; Back → exit prompt; Change
server → Back returns), code sign-in approved through the API, a declined code → Get a new code, email sign-in (wrong
password, lapsed account → no-membership notice), PIN profile (wrong, then right, digits keys), Kids home / rail /
settings, Home rows, hero, row memory, rail, Back chain and exit prompt, error states with Try again (home, title, My
List, server unreachable), title page (My List, rating, episodes, seasons, More like this, cast → person), search typed
on the on-screen keyboard (results, no results), My List (hold OK removes, focus stays in place), the My List and
Continue Watching rows of Home updated after changes, autoplay setting, Terms dialog, sign out, and the player: direct
play (MP4, MKV), HLS via hls.js and via the built-in player (Chromium has both), a transcode (HEVC title), seek preview
+ jump, the media keys, audio & subtitles panel with drawn WebVTT (embedded and the profile's preference), quality
panel, pause / heartbeats / stop, skip intro, up next (controls shown and hidden again) → next episode, end screen →
Watch again, screens-in-use error → Try again once the other stream stopped. The packaged webOS app was also run from
`file://` at 1280 × 720 (classic script, `Origin: null` CORS incl. My List writes, session restored after a restart,
transcoded HLS through hls.js).
Needs real TVs: the remotes' actual key codes and Magic Remote pointer, `tvinputdevice` / `platformBack` /
`productinfo`, MSE and native HLS behaviour of each model year (Tizen 5.5–8, webOS 5–24), HDR / Dolby audio
passthrough, memory limits with long rows, and store certification.
