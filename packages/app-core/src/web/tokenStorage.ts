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

/**
 * Web app in cookie mode (`cookieRefresh: true`): the refresh token lives in the httpOnly `vc_refresh` cookie
 * and the access token only in memory, so nothing is persisted. Sign-in / sign-out are broadcast to the other
 * tabs (BroadcastChannel), which follow along.
 */
export function createWebTokenStorage(options: { channelName?: string | false } = {}): TokenStorage {
  const channel = openChannel(options.channelName ?? 'viaucloudy-session');
  return {
    load: async () => null,
    save: async () => {
      channel?.postMessage('updated');
    },
    clear: async () => {
      channel?.postMessage('cleared');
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
