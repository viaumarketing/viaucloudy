import type { ClientIdentity } from '@viaucloudy/api-client';

const STORAGE_KEY = 'viaucloudy.device';
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.1.0';

export interface StoredDevice {
  /** Stable id of this browser installation (kept for diagnostics; the API identifies devices per session). */
  id: string;
  /** Shown in "Manage devices", e.g. "Chrome on macOS". Computed once so it stays stable across updates. */
  name: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** "Chrome on macOS", "Safari on iPhone", "Firefox on Windows" … (best effort, never throws). */
export function describeBrowser(userAgent: string): string {
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS/.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS/.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Windows/.test(ua)
              ? 'Windows'
              : /Linux/.test(ua)
                ? 'Linux'
                : null;
  return os ? `${browser} on ${os}` : browser;
}

const randomId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The device record persisted in localStorage (created on first use; in-memory when storage is unavailable). */
export function loadDevice(storage: StorageLike | null, userAgent: string): StoredDevice {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredDevice>;
      if (typeof parsed.id === 'string' && typeof parsed.name === 'string' && parsed.name.trim()) {
        return { id: parsed.id, name: parsed.name.slice(0, 100) };
      }
    }
  } catch {
    // corrupted or blocked storage: start over
  }
  const device: StoredDevice = { id: randomId(), name: describeBrowser(userAgent) };
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(device));
  } catch {
    // private mode / quota: keep it in memory
  }
  return device;
}

/** Identity sent with sign-in (`device` in register / login): platform `web`, a stable name, app version. */
export function webIdentity(): ClientIdentity {
  if (typeof window === 'undefined')
    return { platform: 'web', deviceName: 'Web browser', appVersion: APP_VERSION };
  let storage: StorageLike | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  const device = loadDevice(storage, window.navigator.userAgent);
  return { platform: 'web', deviceName: device.name, appVersion: APP_VERSION };
}
