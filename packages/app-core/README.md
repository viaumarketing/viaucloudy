# @viaucloudy/app-core

The shared React layer of every ViauCloudy client — the Next.js web app, the Expo phone/tablet app, the
react-native-tvos TV app and the Vite Tizen/webOS app. It ships TypeScript source (consumers compile it:
Next `transpilePackages`, Metro, Vite).

| Entry                      | Contents                                                                                                                                                        | Runs in                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@viaucloudy/app-core`     | client factory + provider, session store, TanStack Query hooks + keys, `PlaybackController` / `usePlayback`, capability profiles, formatters                    | everywhere (no DOM globals — checked by `tsconfig.native.json` and a node-environment test) |
| `@viaucloudy/app-core/web` | `detectWebCapabilities`, `createWebTokenStorage`, `createLocalStorageTokenStorage`, `createVideoElementAdapter`, `useVideoElementAdapter`, `documentVisibility` | browsers, Tizen, webOS                                                                      |

Peer dependencies: `react` 19.3, `@tanstack/react-query` ^5.108.

## Setup

### Web (Next.js, cookie mode)

```tsx
'use client';
import { QueryClient } from '@tanstack/react-query';
import { createAppClient, ViauCloudyProvider } from '@viaucloudy/app-core';
import { createWebTokenStorage } from '@viaucloudy/app-core/web';

export function Providers({ children }: { children: React.ReactNode }) {
  const [{ api, session, queryClient }] = useState(() => ({
    ...createAppClient({
      baseUrl: '', // same origin: /api/v1 is proxied to the server
      identity: { platform: 'web', deviceName: 'Chrome on macOS' },
      cookieRefresh: true, // refresh token in the httpOnly vc_refresh cookie, access token in memory
      storage: createWebTokenStorage(), // also signs other tabs in/out
    }),
    queryClient: new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } }),
  }));
  return (
    <ViauCloudyProvider api={api} session={session} queryClient={queryClient}>
      {children}
    </ViauCloudyProvider>
  );
}
```

### React Native (Expo phone/tablet, Apple TV / Android TV)

```tsx
import * as SecureStore from 'expo-secure-store';
import { createAppClient, createSecureStoreTokenStorage, ViauCloudyProvider } from '@viaucloudy/app-core';

const { api, session } = createAppClient({
  baseUrl: 'https://watch.example.com',
  identity: {
    platform: Platform.isTV ? 'android_tv' : 'android',
    deviceName: Device.deviceName ?? 'Android',
    appVersion,
  },
  storage: createSecureStoreTokenStorage(SecureStore), // refresh token in the keychain / keystore
});
const queryClient = new QueryClient();

export default function App() {
  return (
    <ViauCloudyProvider api={api} session={session} queryClient={queryClient}>
      <Root />
    </ViauCloudyProvider>
  );
}
```

Tizen / webOS: `createAppClient({ …, storage: createLocalStorageTokenStorage() })` (token mode, no cookies).

`ViauCloudyProvider` renders `QueryClientProvider`, bootstraps the session on mount (`bootstrap={false}` to do it
yourself) and binds the query cache to the session: sign-out / expiry / another account → `queryClient.clear()`;
another profile → every profile-scoped cache is removed; a query or mutation failing with 401 → expiry check.
`useApi()` returns the api-client (e.g. `api.image(key, 342)`), `useSessionStore()` the store.

## Session

States (`useSession().status`): `loading` (bootstrapping) → `signedOut` (`reason`: `initial` | `signed_out` |
`expired`) | `signedIn` (with the `/auth/me` payload) | `error` (server unreachable while restoring — tokens are
kept; `session.bootstrap()` retries).

```tsx
const { status, me, profile, needsProfile, isEntitled, isStaff, isOwner, isKidsProfile } = useSession();
if (needsProfile) return <WhoIsWatching />;
if (!isEntitled) return <ChoosePlan />;
```

`useSessionState()` returns the raw state without the derived flags (`deriveSession(state)` adds them).

Actions on `useSessionStore()` (or the mutation hooks `useSignIn`, `useSignUp`, `useSignOut`, `useSelectProfile`):
`bootstrap()`, `signIn({ email, password })`, `signUp({ email, password, displayName })`, `signOut()`,
`selectProfile(id, { pin })` → `{ ok: true, me } | { ok: false, reason: 'pin_required' | 'invalid_pin' | 'rate_limited' }`,
`refreshMe()` (never rejects), `patchMe(fn)`. Bootstrap: web refreshes via the cookie then loads `/auth/me`; native
uses the stored access token (refreshed transparently on 401) or the stored refresh token. A refresh that fails
offline — or is answered 5xx / 429, e.g. by a reverse proxy while the server restarts — never signs anyone out; only a
rejected refresh (401) does. A sign-in started while a sign-out is still revoking waits for it (the logout clears the
stored tokens when it settles). Tokens stored or cleared while a refresh is in flight win over its answer: a profile
switch, sign-in or sign-out made meanwhile is never undone by a refresh the server handled before it but answered
last (in token mode its rotated refresh token is still kept).

The session always shows the profile the server serves: when a profile switch succeeded but `/auth/me` failed, or a
token refresh brings another profile (web cookie mode: every tab shares one server session, so a profile picked in
another tab arrives with this tab's next refresh), the session goes back to `needsProfile` instead of showing one
profile while the catalog is served for another. `createAppClient` wires this (`onTokens` → `session.handleTokens`);
for an api-client built elsewhere forward `onTokens` and `onSessionExpired` yourself.

A stale token is replaced on its own as well. The server refuses an access token that names a profile deleted or
PIN-locked on another device since (403 `forbidden` with `details.reason: 'restricted_profile'`, failing closed),
also on account, billing and TV-code routes. While the session shows no restricted profile, such a refusal makes the
client refresh the token once (the new one carries the session's current selection, usually none), reload
`/auth/me` and send the request again, so a grown-up is never told "not available on a restricted profile" for a
profile that is gone. If the re-read session shows a kids or teen profile, the refusal stands. A request is retried
at most once, and refusals of the same token share one refresh while it is in flight. When that refresh fails without
ending the session (offline, or answered 5xx / 429 while the server restarts), the next refusal tries again. A
refused request is never sent again under another account or profile than it was sent for: when the session signed
out or in, or another profile was picked, at any point from sending the request to the end of the recovery (also
while the refusal was still on its way), or the refresh brought another account (cookie mode, another tab), the
refusal stands. A profile selection that failed (wrong PIN) changes nothing and does not count. `createAppClient`
wires this too (`recover` → `session.recoverRefusedProfile`; the api-client only asks while `http.tokenGeneration`,
which every sign-in, profile switch and sign-out changes but a refresh does not, is the same as when the request was
sent).

TV sign-in by code:

```tsx
const { state, start } = useDeviceCodeSignIn(); // requests a code on mount, polls, signs in on approval
state.status === 'pending' && (
  <ShowCode
    code={state.code.userCode}
    url={state.code.verificationUrl}
    qr={state.code.verificationUrlComplete}
  />
);
state.status === 'expired' && <Button onPress={start}>Get a new code</Button>; // also 'denied', 'error'
```

Token storage adapters implement `TokenStorage { load, save, clear, subscribe?, mayHaveSession? }`:
`createMemoryTokenStorage()`, `createSecureStoreTokenStorage(secureStoreModule, { key, options })`, and from `/web`
`createWebTokenStorage({ channelName, markerStorage, markerKey })` and `createLocalStorageTokenStorage()`.

`createWebTokenStorage()` persists no token. It keeps a marker (`viaucloudy.web-session` = `1` in localStorage)
while this browser holds a session: set whenever tokens are issued, removed on sign-out or a rejected refresh.
`mayHaveSession()` reads it, and the bootstrap skips `POST /auth/refresh` without it — so visitors who never
signed in do not cause a 401 (and a console error) on every page load. A browser whose localStorage was cleared
while the cookie survived appears signed out until the next sign-in; without localStorage the bootstrap always
asks the server.

## Queries

Every api-client method has a hook. Query hooks accept TanStack options (minus `queryKey`/`queryFn`/`select`) and are
enabled only in their scope: **account** (signed in), **profile** (profile selected + entitled — the profile id is
part of every key) or **admin** (owner/admin). Infinite hooks page with the server's `nextCursor`
(`flattenPages(data)` flattens them).

| Domain             | Queries                                                                                                                                                                                                                                    | Mutations                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| system             | `useSystemInfo`, `useLegalInfo`, `useHealth`                                                                                                                                                                                               |                                                                                                                                                                                                                                                 |
| account            | `useProfiles`, `useAvatars`, `useDevices`, `useDeviceCodeInfo(userCode)`                                                                                                                                                                   | `useForgotPassword`, `useResetPassword`, `useChangePassword`, `useUpdateAccount`, `useApproveDeviceCode`, `useCreateProfile`, `useUpdateProfile`, `useSetProfilePin`, `useDeleteProfile`, `useRevokeDevice`, `useSignOutAllDevices`             |
| billing            | `usePlans`, `useSubscription`, `useInvoices`, `useAdminPlans`                                                                                                                                                                              | `useCheckout` (→ `{ url }`), `useBillingPortal`, `useChangePlan`, `useCancelSubscription`, `useResumeSubscription`, `useAdminCreatePlan`, `useAdminUpdatePlan`, `useAdminDeletePlan`, `useAdminGrantSubscription`, `useAdminRevokeSubscription` |
| catalog            | `useHome(type)`, `useRow(rowId, { seed })`∞, `useNewAndPopular`, `useBrowse(filters)`∞, `useGenres`, `useTitle`, `useSeason`, `useSimilar`, `useSearch(q, { debounceMs })`, `usePerson`, `useMyList`∞, `useHistory`∞, `usePrefetchTitle()` | `useSetInMyList` / `useAddToMyList` / `useRemoveFromMyList`, `useRateTitle`, `useHideFromContinueWatching` (all optimistic with rollback)                                                                                                       |
| playback           | `useNextEpisode`, `usePlayback`                                                                                                                                                                                                            | `useSyncOfflineProgress`                                                                                                                                                                                                                        |
| admin              | `useAdminStats`, `useAdminUsers`∞, `useAdminUser`, `useAdminTitles`∞, `useAdminTitle`, `useAdminCollections`, `useAdminCollection`, `useAdminSettings`, `useAdminSessions` (polls), `useAdminAudit`∞, `useAdminJobs`                       | `useAdminCreateUser`, `useAdminUpdateUser`, `useAdminDeleteUser`, `useAdminUpdateTitle`, `useAdminUpdateEpisode`, `useAdminCreate/Update/DeleteCollection`, `useAdminUpdateSettings`, `useAdminStopSession`                                     |
| library / metadata | `useLibraries`, `useLibrary`, `useScanStatus` (poll while scanning), `useFolderBrowser`, `useMediaFiles`∞, `useMetadataStatus`, `useMatchCandidates`                                                                                       | `useCreateLibrary`, `useUpdateLibrary`, `useDeleteLibrary`, `useScanLibrary`, `useScanAllLibraries`, `useAssignMediaFile`, `useIgnoreMediaFile`, `useApplyMatch`, `useRefreshTitleMetadata`, `useRefreshAllMetadata`                            |

∞ = `useInfiniteQuery`. Mutations invalidate what they change, e.g. plan changes refresh `me`, the subscription,
invoices and every profile's catalog; profile maturity edits invalidate that profile's catalog; admin title /
collection / library edits invalidate the viewers' catalog; finishing playback refreshes Continue Watching, the
title's progress and history. My List / rating changes patch `userState` in every cached card and detail at once;
a failure rolls back only its own change (overlapping toggles keep theirs) and the listings are re-synced once the
last one settled. Hooks that keep previous results while new ones load (browse, search, seasons, match candidates)
never show another profile's or title's data (`keepPreviousWithin(prefix)` / `usePreviousDataWithin` for your own).
Keys come from `queryKeys` (`['vc', 'public' | 'account' | 'profile' | 'admin', …]`) for your own prefetching.

## Playback

`PlaybackController` is framework-agnostic; `usePlayback` binds it to React (autoplay follows the profile's
`autoplayNextEpisode`, unmount stops the session with its final position). Platforms implement `PlayerAdapter`
(`load(url, startMs, mime)`, `play`, `pause`, `seekTo`, `getPositionMs`, `getDurationMs`, `isPaused`, `isBuffering`,
`subscribe(events)`, optional `setSubtitleTrack`, `unload`); `/web` ships `createVideoElementAdapter(video, { attachHls })`
and the `useVideoElementAdapter({ attachHls })` hook (`{ ref, adapter }`).

```tsx
const video = useVideoElementAdapter({ attachHls }); // from /web: one adapter per mounted <video>
const { state, controller } = usePlayback({
  adapter: video.adapter,
  capabilities: () => detectWebCapabilities(),
  visibility: documentVisibility,
  onEpisodeChange: (ep) => history.replaceState(null, '', `/watch/${ep.titleId}?episode=${ep.episodeId}`),
});
useEffect(() => {
  void controller.start({ titleId, episodeId });
}, [controller, titleId, episodeId]); // no-op for the episode already playing
<video ref={video.ref} playsInline />; // not an inline ref creating adapters: that re-renders forever
{
  state.canSkipIntro && <Button onClick={() => controller.skipIntro()}>Skip intro</Button>;
}
{
  state.upNext && (
    <UpNext
      episode={state.upNext.episode}
      countdownMs={state.upNext.countdownMs} // null = autoplay off: show a "Next episode" button
      onPlay={() => controller.playNext()}
      onDismiss={() => controller.cancelAutoplay()}
    />
  );
}
{
  state.status === 'error' && (
    <PlaybackError
      error={state.error}
      onRetry={state.error?.retryable ? () => controller.retry() : undefined}
    />
  );
}
```

It sends heartbeats every `heartbeatIntervalMs` (10 s) and on pause / seek / hidden (one requested while another is
in flight follows right after it); switches audio, subtitles and quality through `/playback/{id}/switch` — one at a
time, in order — and reloads at the current position when the stream changed (text subtitles are side-loaded without
a reload when the adapter supports it; a refused switch keeps the current stream and sets `state.switchError`); while
a stream loads, the player's transitional events and clock are ignored (the last known position is reported); exposes skip intro / credits from the markers;
prefetches the next episode 30 s before the credits and runs a 10 s autoplay countdown (paused while paused);
honours server stop instructions (`controller.stop({ keepalive: true })` sends the final stop with
`fetch(…, { keepalive: true })` for a page that is unloading — web `pagehide`); maps errors to `PlaybackError.code` (`stream_limit_reached` with who is watching,
`subscription_required`, `content_not_in_plan`, `maturity_restricted`, `stream_ended` + `reason`,
`transcode_limit_reached`, `transcode_failed`, `unsupported_media`, `network`, `player` …). Pass
`startPositionMs` (e.g. a `PlayTarget.positionMs`) to resume explicitly, `fromBeginning: true` to start over, or
neither to let the server resume from the profile's progress.

## Device capabilities

`buildCapabilities(platform, { screen, add, hdr, maxBitrateKbps, … })` returns the `capabilities` of
`POST /playback/start` from documented static profiles (`PLATFORM_CAPABILITIES`) for `ios`, `ipados`, `android`,
`android_tablet`, `android_tv`, `fire_tv`, `apple_tv`, `tizen`, `webos` and `web`. On the web,
`detectWebCapabilities()` probes `MediaSource.isTypeSupported` / `canPlayType` (native HLS on Safari, HEVC/AV1/VP9,
Dolby audio), HDR via `matchMedia('(dynamic-range: high)')` + a 10-bit decoder, and the resolution from screen size ×
devicePixelRatio (`{ platform: 'tizen' | 'webos' }` merges with the TV profile and keeps its 4K ceiling).

## Formatters

`formatRuntime(112)` "1h 52m" · `formatYearRange(2019, 2023)` "2019-2023" · `formatTitleYears(title)` ·
`formatEpisodeCode(1, 3)` "S1:E3" · `formatEpisodeLabel` · `formatSeasonName` · `formatMaturity(13, 'PG-13')` ·
`formatMaturityLevel(7)` "Older kids (7+)" · `formatPrice(plan)` "$9.99/mo" · `formatMoney(1250, 'eur', { locale })` ·
`formatMonthlyEquivalent` · `formatRelativeTime(date)` "3 minutes ago" · `formatDate` · `formatQuality('2160p')` "4K" ·
`formatFileSize(bytes)` "1.4 GB" · `formatPlaybackTime(ms)` "1:02:09" · `formatRemainingTime` · `formatSubscriptionStatus`
· `formatPlatform` · `formatDurationMs(ms)` "1h 52m".

`useDebouncedValue(value, delayMs)` is the debounce `useSearch` uses, for your own search-as-you-type fields.

## Development

```bash
pnpm --filter @viaucloudy/app-core test        # vitest + jsdom + Testing Library, fake fetch route table (test/fakeServer.ts)
pnpm --filter @viaucloudy/app-core typecheck   # DOM build + platform-neutral (no DOM lib) build of the main entry
```
