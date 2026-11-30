import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  createSecureStoreTokenStorage,
  withLegacyTokenStorage,
  type SecureStoreLike,
  type TokenStorage,
} from '@viaucloudy/app-core';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

/**
 * Where the refresh token lives on the TV:
 *
 * - Apple TV: the tvOS keychain (expo-secure-store), readable after the first unlock.
 * - Android TV / Google TV / Fire TV: the Android Keystore (expo-secure-store encrypts the value with a
 *   Keystore key and keeps the ciphertext in SharedPreferences).
 * - Fallback: some TV boxes ship a broken Keystore (key generation fails or `isAvailableAsync()` is false).
 *   The session then lives in the app's private AsyncStorage instead: still sandboxed to the app, but not
 *   hardware-backed. `createTokenStorage` decides on the first read and keeps that choice for the launch.
 *
 * One entry per server (its exact URL, scheme included), so the sessions of different servers — or of
 * `https://` and `http://` of one host — never mix. A session stored by an older version under the scheme-less
 * key moves over for an https server only.
 */
export function createTokenStorage(serverUrl: string): TokenStorage {
  const key = `viaucloudy.tv.session.${serverStorageKey(serverUrl)}`;
  const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
  let backend: Promise<SecureStoreLike<SecureStore.SecureStoreOptions>> | null = null;

  const choose = () =>
    (backend ??= SecureStore.isAvailableAsync()
      .then(async (available) => {
        if (!available) return asyncStorageStore;
        // Probe once: a Keystore that cannot create keys throws here, not in isAvailableAsync().
        await SecureStore.setItemAsync(`${key}.probe`, '1', options);
        await SecureStore.deleteItemAsync(`${key}.probe`, options);
        return SecureStore;
      })
      .catch(() => asyncStorageStore));

  const lazy: SecureStoreLike<SecureStore.SecureStoreOptions> = {
    getItemAsync: async (k, o) => (await choose()).getItemAsync(k, o),
    setItemAsync: async (k, v, o) => (await choose()).setItemAsync(k, v, o),
    deleteItemAsync: async (k, o) => (await choose()).deleteItemAsync(k, o),
  };
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createSecureStoreTokenStorage(lazy, { key, options }),
    legacyKey ? createSecureStoreTokenStorage(lazy, { key: `viaucloudy.tv.session.${legacyKey}`, options }) : null,
  );
}

/** App-private AsyncStorage with the SecureStore call shape (fallback only). */
const asyncStorageStore: SecureStoreLike<SecureStore.SecureStoreOptions> = {
  getItemAsync: (k) => AsyncStorage.getItem(k),
  setItemAsync: (k, v) => AsyncStorage.setItem(k, v),
  deleteItemAsync: (k) => AsyncStorage.removeItem(k),
};
