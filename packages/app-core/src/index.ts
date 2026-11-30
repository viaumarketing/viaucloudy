/**
 * @viaucloudy/app-core — the shared React layer of every ViauCloudy client (Next.js web, Expo phone/tablet,
 * react-native-tvos, Tizen/webOS). Platform-neutral: no DOM globals here; browser-only helpers live in
 * `@viaucloudy/app-core/web`.
 */

// Client + providers
export {
  createAppClient,
  createSessionStore,
  type AppClient,
  type AppClientOptions,
} from './client/createAppClient';
export { useApi, useSessionStore, ViauCloudyProvider, type ViauCloudyProviderProps } from './client/context';

// Session
export {
  deriveSession,
  getMe,
  isEntitled,
  isKidsProfile,
  isRestrictedProfile,
  isStaff,
  LOADING_SESSION,
  needsProfile,
  type SessionState,
  type SessionStatus,
  type SessionView,
  type SignedOutReason,
} from './session/state';
export {
  SessionStore,
  type ProfileSelectionFailure,
  type SelectProfileResult,
  type SignInInput,
  type SignUpInput,
} from './session/store';
export { DeviceCodeSignIn, SLOW_DOWN_STEP_MS, type DeviceCodeState } from './session/deviceCode';
export { bindQueryClient } from './session/queryBinding';
export {
  bindProfileRequired,
  isProfileRequiredError,
  leaveProfileOnProfileRequired,
} from './session/profileRequired';
export { readAccessTokenIdentity, type AccessTokenIdentity } from './session/tokenClaims';
export {
  createMemoryTokenStorage,
  createSecureStoreTokenStorage,
  EMPTY_TOKENS,
  parseStoredTokens,
  PersistentTokenStore,
  serializeTokens,
  type SecureStoreLike,
  type SecureStoreTokenStorageOptions,
  type TokenStorage,
  type TokenStorageEvent,
  withLegacyTokenStorage,
} from './session/tokenStorage';
export {
  useDeviceCodeSignIn,
  useMe,
  useSelectProfile,
  useSession,
  useSessionState,
  useSignIn,
  useSignOut,
  useSignUp,
  type SelectProfileVariables,
  type UseDeviceCodeSignInResult,
} from './session/hooks';

// Queries
export { queryKeys, type QueryKeys } from './query/keys';
export {
  flattenPages,
  keepPreviousWithin,
  usePreviousDataWithin,
  type Cursor,
  type InfiniteQueryOptions,
  type QueryOptions,
} from './query/options';
export { CacheTransaction, mapTitleObjects } from './query/catalogCache';
export * from './query/system';
export * from './query/account';
export * from './query/billing';
export * from './query/catalog';
export * from './query/playback';
export * from './query/admin';
export * from './query/library';

// Playback
export type { PlayerAdapter, PlayerEvent, SideloadedSubtitle, VisibilitySource } from './playback/adapter';
export {
  clampPositionMs,
  DEFAULT_AUTOPLAY_COUNTDOWN_MS,
  DEFAULT_CREDITS_FALLBACK_MS,
  DEFAULT_NEXT_PREFETCH_MS,
  PlaybackController,
  streamIdentity,
  type EndedSession,
  type PlaybackControllerOptions,
  type PlaybackSnapshot,
  type PlaybackStatus,
  type PlayRequest,
  type StopOptions,
  type TrackChange,
  type UpNext,
} from './playback/controller';
export {
  mapPlaybackError,
  playbackErrorFromStopReason,
  type PlaybackError,
  type PlaybackErrorCode,
} from './playback/errors';
export { usePlayback, type UsePlaybackOptions, type UsePlaybackResult } from './playback/usePlayback';

// Device capabilities
export {
  buildCapabilities,
  type BuildCapabilitiesOptions,
  type CapabilityAdditions,
  type Size,
} from './capabilities/build';
export { PLATFORM_CAPABILITIES, type PlatformCapabilities } from './capabilities/profiles';

// Formatting
export * from './format/time';
export * from './format/media';
export * from './format/money';

// Utilities
export { errorCode, isAbortError, isApiError, isRestrictedProfileError, isTransientError } from './lib/errors';
export {
  formatWait,
  parseRetryAfter,
  rateLimitMessage,
  retryAfterSeconds,
  withRetryAfterDetails,
} from './lib/rateLimit';
export { useDebouncedValue } from './lib/useDebouncedValue';
