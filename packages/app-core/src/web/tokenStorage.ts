import type { StoredTokens } from '@viaucloudy/api-client';
import {
  parseStoredTokens,
  serializeTokens,
  type TokenStorage,
  type TokenStorageEvent,
} from '../session/tokenStorage';

type Listener = (event: TokenStorageEvent) => void;

interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

const isStorageEvent = (value: unknown): value is TokenStorageEvent =>
  value === 'cleared' || value === 'updated';

function openChannel(name: string | false): ChannelLike | null {
  // Not during SSR: Node has BroadcastChannel too, and a channel per server render would leak.
  if (name === false || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

type MarkerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface WebTokenStorageOptions {
  /** BroadcastChannel that keeps the tabs in sync (default `viaucloudy-session`); `false` = none. */
  channelName?: string | false;
  /**
   * Where the "signed in from this browser" marker lives (default `localStorage`; `false` = no marker, every
   * bootstrap asks the server).
   */
  markerStorage?: MarkerStorage | false;
  /** Default `viaucloudy.web-session`. */
  markerKey?: string;
}

function defaultMarkerStorage(): MarkerStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null; // the getter throws where site data is blocked
  } catch {
    return null;
  }
}

/**
 * Web app in cookie mode (`cookieRefresh: true`): the refresh token lives in the httpOnly `vc_refresh` cookie
 * and the access token only in memory, so no token is persisted. Sign-in / sign-out are broadcast to the other
 * tabs (BroadcastChannel), which follow along.
 *
 * JavaScript cannot see the httpOnly cookie, so a marker in localStorage (no token, just "1") records that
 * this browser signed in: it is set whenever tokens are issued and removed on sign-out or a rejected refresh.
 * Without it the bootstrap skips `POST /auth/refresh`, which would only answer 401 to every visitor of the
 * storefront (one failed request and a console error per page load). Where localStorage is unavailable the
 * bootstrap always asks the server.
 */
export function createWebTokenStorage(options: WebTokenStorageOptions = {}): TokenStorage {
  const channel = openChannel(options.channelName ?? 'viaucloudy-session');
  const markerKey = options.markerKey ?? 'viaucloudy.web-session';
  const markers = () =>
    options.markerStorage === false ? null : (options.markerStorage ?? defaultMarkerStorage());
  const writeMarker = (present: boolean) => {
    try {
      const storage = markers();
      if (present) storage?.setItem(markerKey, '1');
      else storage?.removeItem(markerKey);
    } catch {
      // Storage full or blocked: mayHaveSession() then answers from what is there (or "maybe").
    }
  };
  return {
    load: async () => null,
    save: async () => {
      writeMarker(true); // before the broadcast: the other tabs bootstrap when they receive it
      channel?.postMessage('updated');
    },
    clear: async () => {
      writeMarker(false);
      channel?.postMessage('cleared');
    },
    mayHaveSession() {
      try {
        const storage = markers();
        return !storage || storage.getItem(markerKey) !== null;
      } catch {
        return true;
      }
    },
    subscribe(listener: Listener) {
      if (!channel) return () => undefined;
      const onMessage = (event: { data: unknown }) => {
        if (isStorageEvent(event.data)) listener(event.data);
      };
      channel.addEventListener('message', onMessage);
      return () => channel.removeEventListener('message', onMessage);
    },
  };
}

export interface LocalStorageTokenStorageOptions {
  /** Default `viaucloudy.session`. */
  key?: string;
  /** Default `globalThis.localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/**
 * Samsung Tizen / LG webOS apps (token mode): keeps the tokens in localStorage, which those runtimes persist
 * per app. Do not use on the public web — prefer cookie mode there.
 */
export function createLocalStorageTokenStorage(options: LocalStorageTokenStorageOptions = {}): TokenStorage {
  const key = options.key ?? 'viaucloudy.session';
  const storage = () => options.storage ?? globalThis.localStorage;
  return {
    load: async () => {
      try {
        return parseStoredTokens(storage().getItem(key));
      } catch {
        return null;
      }
    },
    save: async (tokens: StoredTokens) => {
      storage().setItem(key, serializeTokens(tokens));
    },
    clear: async () => {
      storage().removeItem(key);
    },
    subscribe(listener: Listener) {
      if (typeof window === 'undefined') return () => undefined;
      const onStorage = (event: StorageEvent) => {
        if (event.key === key) listener(event.newValue ? 'updated' : 'cleared');
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
  };
}
