import { withLegacyTokenStorage, type TokenStorage } from '@vyntrix/app-core';
import { createLocalStorageTokenStorage } from '@vyntrix/app-core/web';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

/**
 * Browser preview of the TV app: expo-secure-store has no web implementation, so the session is kept in
 * localStorage in token mode, like the Tizen / webOS apps. Keyed by the exact server URL (see tokenStorage.ts).
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createLocalStorageTokenStorage({ key: `vyntrix.tv.session.${serverStorageKey(serverUrl)}` }),
    legacyKey ? createLocalStorageTokenStorage({ key: `vyntrix.tv.session.${legacyKey}` }) : null,
  );
}
