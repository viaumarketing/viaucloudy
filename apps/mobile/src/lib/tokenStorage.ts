import * as SecureStore from 'expo-secure-store';
import { createSecureStoreTokenStorage, withLegacyTokenStorage, type TokenStorage } from '@viaucloudy/app-core';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

/**
 * iOS keychain / Android keystore (expo-secure-store). One entry per server (its exact URL, scheme included),
 * readable after the first unlock so a resumed app can refresh its session in the background (e.g. during
 * Picture in Picture). A session stored by an older version under the scheme-less key moves over for an https
 * server only.
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createSecureStoreTokenStorage(SecureStore, { key: `viaucloudy.session.${serverStorageKey(serverUrl)}`, options }),
    legacyKey ? createSecureStoreTokenStorage(SecureStore, { key: `viaucloudy.session.${legacyKey}`, options }) : null,
  );
}
