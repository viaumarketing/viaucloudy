import { withLegacyTokenStorage, type TokenStorage } from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

/**
 * Web build (browser preview of the phone app): expo-secure-store has no web implementation, so the session is
 * kept in localStorage in token mode, like the TV web apps. Keyed by the exact server URL (see tokenStorage.ts).
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createLocalStorageTokenStorage({ key: `viaucloudy.session.${serverStorageKey(serverUrl)}` }),
    legacyKey ? createLocalStorageTokenStorage({ key: `viaucloudy.session.${legacyKey}` }) : null,
  );
}
