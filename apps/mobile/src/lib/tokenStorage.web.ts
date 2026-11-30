import type { TokenStorage } from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { serverStorageKey } from './serverAddress';

/**
 * Web build (browser preview of the phone app): expo-secure-store has no web implementation, so the session is
 * kept in localStorage in token mode, like the TV web apps.
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  return createLocalStorageTokenStorage({ key: `viaucloudy.session.${serverStorageKey(serverUrl)}` });
}
