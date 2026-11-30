import type { TokenStorage } from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { serverStorageKey } from './serverAddress';

/**
 * Browser preview of the TV app: expo-secure-store has no web implementation, so the session is kept in
 * localStorage in token mode, like the Tizen / webOS apps.
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  return createLocalStorageTokenStorage({ key: `viaucloudy.tv.session.${serverStorageKey(serverUrl)}` });
}
