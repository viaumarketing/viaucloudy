/**
 * Browser-only helpers (web app, Tizen / webOS app). Import from `@viaucloudy/app-core/web`; the main entry
 * stays free of DOM globals so it runs in React Native.
 */
export {
  detectWebCapabilities,
  type DetectWebCapabilitiesOptions,
  type WebMediaEnvironment,
} from './capabilities';
export {
  createLocalStorageTokenStorage,
  createWebTokenStorage,
  type LocalStorageTokenStorageOptions,
  type WebTokenStorageOptions,
} from './tokenStorage';
export { createVideoElementAdapter, type HlsAttacher, type VideoElementAdapterOptions } from './videoAdapter';
export { useVideoElementAdapter, type VideoElementAdapterBinding } from './useVideoElementAdapter';
export { documentVisibility } from './visibility';
