import { withLegacyTokenStorage, type TokenStorage } from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

/**
 * Browser preview of the TV app: expo-secure-store has no web implementation, so the session is kept in
 * localStorage in token mode, like the Tizen / webOS apps. Keyed by the exact server URL (see tokenStorage.ts).
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createLocalStorageTokenStorage({ key: `viaucloudy.tv.session.${serverStorageKey(serverUrl)}` }),
    legacyKey ? createLocalStorageTokenStorage({ key: `viaucloudy.tv.session.${legacyKey}` }) : null,
  );
}
