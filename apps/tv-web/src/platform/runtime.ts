import { TIZEN_MEDIA_KEYS } from './keys';

/**
 * Which TV runtime the app runs in, and the few platform APIs it uses: device name and panel resolution (for
 * "Manage devices" and the playback capabilities), media key registration (Tizen) and leaving the app.
 *
 * - **Tizen**: the WRT exposes `tizen` (application, tvinputdevice) always and `webapis` (productinfo) when
 *   `$WEBAPIS/webapis/webapis.js` is loaded — the Tizen package adds that script to index.html.
 * - **webOS**: `PalmSystem` (deviceInfo JSON, platformBack) is injected into every web app.
 * - **browser**: development preview and automated checks.
 */
export type TvRuntime = 'tizen' | 'webos' | 'browser';

interface TizenGlobal {
  application?: { getCurrentApplication?: () => { exit?: () => void; hide?: () => void } };
  tvinputdevice?: {
    registerKey?: (name: string) => void;
    registerKeyBatch?: (names: string[], success?: () => void, error?: (e: unknown) => void) => void;
  };
  systeminfo?: unknown;
}

interface WebapisGlobal {
  productinfo?: {
    getRealModel?: () => string;
    getModel?: () => string;
    getFirmware?: () => string;
    isUdPanelSupported?: () => boolean;
    is8KPanelSupported?: () => boolean;
  };
}

interface PalmSystemGlobal {
  /** JSON: { modelName, platformVersion, screenWidth, screenHeight, uhd, … } (fields vary by webOS version). */
  deviceInfo?: string;
  platformBack?: () => void;
}

export interface RuntimeEnvironment {
  userAgent: string;
  tizen?: TizenGlobal;
  webapis?: WebapisGlobal;
  PalmSystem?: PalmSystemGlobal;
}

function currentEnvironment(): RuntimeEnvironment {
  const g = globalThis as unknown as {
    tizen?: TizenGlobal;
    webapis?: WebapisGlobal;
    PalmSystem?: PalmSystemGlobal;
    navigator?: { userAgent?: string };
  };
  return {
    userAgent: g.navigator?.userAgent ?? '',
    tizen: g.tizen,
    webapis: g.webapis,
    PalmSystem: g.PalmSystem,
  };
}

export function detectRuntime(env: RuntimeEnvironment = currentEnvironment()): TvRuntime {
  if (env.tizen || /\bTizen\b/i.test(env.userAgent)) return 'tizen';
  if (env.PalmSystem || /\bWeb0S\b|\bwebOS\b/i.test(env.userAgent)) return 'webos';
  return 'browser';
}

interface WebosDeviceInfo {
  modelName?: string;
  modelNameAscii?: string;
  platformVersion?: string;
  screenWidth?: number;
  screenHeight?: number;
  uhd?: boolean;
  uhd8K?: boolean;
}

function webosDeviceInfo(env: RuntimeEnvironment): WebosDeviceInfo {
  try {
    const raw = env.PalmSystem?.deviceInfo;
    return raw ? (JSON.parse(raw) as WebosDeviceInfo) : {};
  } catch {
    return {};
  }
}

function safe<T>(read: () => T): T | null {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

/** "Chrome", "Firefox", "Safari", "Edge" from a user agent (for the browser preview's device name). */
function browserName(userAgent: string): string {
  if (/Edg\//.test(userAgent)) return 'Edge';
  if (/Firefox\//.test(userAgent)) return 'Firefox';
  if (/Chrome\/|Chromium\//.test(userAgent)) return 'Chrome';
  if (/Safari\//.test(userAgent)) return 'Safari';
  return 'a browser';
}

/** What "Manage devices" on the website shows for this TV, e.g. "Samsung TV QN65Q80B", "LG TV OLED55C2". */
export function deviceName(runtime: TvRuntime, env: RuntimeEnvironment = currentEnvironment()): string {
  if (runtime === 'tizen') {
    const model =
      safe(() => env.webapis?.productinfo?.getRealModel?.()) ?? safe(() => env.webapis?.productinfo?.getModel?.());
    return model ? `Samsung TV ${model}` : 'Samsung TV';
  }
  if (runtime === 'webos') {
    const info = webosDeviceInfo(env);
    const model = info.modelNameAscii || info.modelName;
    return model ? `LG TV ${model}` : 'LG TV';
  }
  return `TV app in ${browserName(env.userAgent)}`;
}

/** The OS version line for Settings ("Tizen 6.5", "webOS 6.3.1"), or null. */
export function platformVersion(runtime: TvRuntime, env: RuntimeEnvironment = currentEnvironment()): string | null {
  if (runtime === 'tizen') {
    const match = /Tizen\s+([\d.]+)/i.exec(env.userAgent);
    return match ? `Tizen ${match[1]}` : 'Tizen';
  }
  if (runtime === 'webos') {
    const version = webosDeviceInfo(env).platformVersion;
    return version ? `webOS ${version}` : 'webOS';
  }
  return null;
}

/**
 * Whether the panel is 4K: Tizen `productinfo.isUdPanelSupported()`, webOS `deviceInfo.uhd` (or its screen size).
 * Null when the TV does not say — the TV profile's 4K ceiling then applies (the TV scales down what it cannot show).
 */
export function isUhdPanel(runtime: TvRuntime, env: RuntimeEnvironment = currentEnvironment()): boolean | null {
  if (runtime === 'tizen') return safe(() => env.webapis?.productinfo?.isUdPanelSupported?.() ?? null);
  if (runtime === 'webos') {
    const info = webosDeviceInfo(env);
    if (typeof info.uhd === 'boolean') return info.uhd || info.uhd8K === true;
    if (typeof info.screenWidth === 'number' && info.screenWidth > 0) return info.screenWidth >= 3840;
  }
  return null;
}

/**
 * Tizen sends Play, Pause, Stop, Fast-forward and Rewind to the app only once registered (needs the
 * `http://tizen.org/privilege/tv.inputdevice` privilege). Back (10009) always arrives. No-op elsewhere.
 */
export function registerTizenKeys(env: RuntimeEnvironment = currentEnvironment()): string[] {
  const input = env.tizen?.tvinputdevice;
  if (!input) return [];
  const registered: string[] = [];
  for (const name of TIZEN_MEDIA_KEYS) {
    try {
      input.registerKey?.(name);
      registered.push(name);
    } catch {
      // Not on this model's remote (e.g. no MediaPlayPause on older remotes).
    }
  }
  return registered;
}

/**
 * Leaves the app: Tizen `application.exit()`, webOS `platformBack()` (back to the launcher, as LG asks apps to
 * do from their first screen), else `window.close()`. Returns false in a browser tab, which cannot be closed.
 */
export function exitApp(runtime: TvRuntime, env: RuntimeEnvironment = currentEnvironment()): boolean {
  if (runtime === 'tizen') {
    const app = safe(() => env.tizen?.application?.getCurrentApplication?.());
    if (app?.exit) {
      app.exit();
      return true;
    }
  }
  if (runtime === 'webos' && env.PalmSystem?.platformBack) {
    env.PalmSystem.platformBack();
    return true;
  }
  if (runtime !== 'browser' && typeof window !== 'undefined') {
    window.close();
    return true;
  }
  return false;
}

export const runtime: TvRuntime = detectRuntime();
