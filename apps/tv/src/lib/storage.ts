import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Small JSON preferences (server address, row memory is in memory only) in AsyncStorage (localStorage on the
 * web preview). Never throws: a broken or unavailable store reads as "nothing saved". Tokens never go here
 * unless the device has no secure storage at all (lib/tokenStorage).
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
  server: 'viaucloudy.tv.server',
} as const;
