import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Small JSON preferences (server address, app settings) in AsyncStorage (localStorage on the web build).
 * Never throws: a broken or unavailable store reads as "nothing saved". Tokens never go here — they live in
 * the keychain / keystore (lib/tokenStorage).
 */
export const prefs = {
  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await AsyncStorage.getItem(key);
      return raw == null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  },
  async set(key: string, value: unknown): Promise<void> {
    try {
      await AsyncStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage full / unavailable: the setting only lasts for this launch.
    }
  },
  async remove(key: string): Promise<void> {
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // ignore
    }
  },
};

export const PREF_KEYS = {
  server: 'viaucloudy.server',
  settings: 'viaucloudy.app-settings',
} as const;
