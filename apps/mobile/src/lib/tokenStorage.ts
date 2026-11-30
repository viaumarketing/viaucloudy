import * as SecureStore from 'expo-secure-store';
import { createSecureStoreTokenStorage, type TokenStorage } from '@viaucloudy/app-core';
import { serverStorageKey } from './serverAddress';

/**
 * iOS keychain / Android keystore (expo-secure-store). One entry per server, readable after the first unlock
 * so a resumed app can refresh its session in the background (e.g. during Picture in Picture).
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  return createSecureStoreTokenStorage(SecureStore, {
    key: `viaucloudy.session.${serverStorageKey(serverUrl)}`,
    options: { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK },
  });
}
