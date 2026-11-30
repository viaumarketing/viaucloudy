import type { StoredTokens, TokenStore } from '@viaucloudy/api-client';

/**
 * Where a client keeps its tokens between launches. Async so it can sit on top of SecureStore, AsyncStorage,
 * localStorage or nothing at all (web cookie mode keeps the access token in memory only).
 */
export interface TokenStorage {
  load(): Promise<StoredTokens | null>;
  save(tokens: StoredTokens): Promise<void>;
  clear(): Promise<void>;
  /**
   * Optional: notifies when another context (another browser tab) signed in or out, so this one can follow.
   * Returns an unsubscribe function.
   */
  subscribe?(listener: (event: TokenStorageEvent) => void): () => void;
  /**
   * Optional, web cookie mode: `false` when this browser cannot hold a refresh cookie (nobody signed in here
   * since the last sign-out or rejected refresh), so the bootstrap skips a refresh that could only answer 401.
   * Omitted (or `true`) means "maybe": the bootstrap asks the server.
   */
  mayHaveSession?(): boolean;
}

export type TokenStorageEvent = 'cleared' | 'updated';

export const EMPTY_TOKENS: StoredTokens = Object.freeze({ accessToken: null, refreshToken: null });

/** Parses what `serializeTokens` wrote; anything malformed reads as "no tokens". */
export function parseStoredTokens(raw: string | null | undefined): StoredTokens | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredTokens> | null;
    if (!value || typeof value !== 'object') return null;
    const accessToken = typeof value.accessToken === 'string' ? value.accessToken : null;
    const refreshToken = typeof value.refreshToken === 'string' ? value.refreshToken : null;
    return accessToken || refreshToken ? { accessToken, refreshToken } : null;
  } catch {
    return null;
  }
}

export const serializeTokens = (tokens: StoredTokens): string =>
  JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });

/** Keeps tokens for the lifetime of the JS context only (tests, kiosk/demo builds). */
export function createMemoryTokenStorage(initial: StoredTokens | null = null): TokenStorage {
  let tokens = initial;
  return {
    load: async () => tokens,
    save: async (next) => {
      tokens = { ...next };
    },
    clear: async () => {
      tokens = null;
    },
  };
}

/** The subset of `expo-secure-store` used here (passed in, so this package has no Expo dependency). */
export interface SecureStoreLike<Options = unknown> {
  getItemAsync(key: string, options?: Options): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: Options): Promise<void>;
  deleteItemAsync(key: string, options?: Options): Promise<void>;
}

export interface SecureStoreTokenStorageOptions<Options> {
  /** SecureStore key (letters, digits, ".", "-", "_"). Default `viaucloudy.session`. */
  key?: string;
  /** Passed to every SecureStore call, e.g. `{ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }`. */
  options?: Options;
}

/**
 * Native apps: persists the refresh token (and the current access token) in the OS keychain / keystore.
 *
 *   import * as SecureStore from 'expo-secure-store';
 *   const storage = createSecureStoreTokenStorage(SecureStore);
 */
export function createSecureStoreTokenStorage<Options = unknown>(
  secureStore: SecureStoreLike<Options>,
  { key = 'viaucloudy.session', options }: SecureStoreTokenStorageOptions<Options> = {},
): TokenStorage {
  return {
    async load() {
      const tokens = parseStoredTokens(await secureStore.getItemAsync(key, options));
      if (!tokens) await secureStore.deleteItemAsync(key, options).catch(() => undefined);
      return tokens;
    },
    save: (tokens) => secureStore.setItemAsync(key, serializeTokens(tokens), options),
    clear: () => secureStore.deleteItemAsync(key, options),
  };
}

/**
 * Moves a session that an older app version kept under another key (`legacy`) to `storage`, once: when `storage`
 * holds no tokens, the legacy entry is copied over and removed. Saving and the rest go to `storage`; clearing
 * (sign-out) clears both. With no `legacy` (null), `storage` is returned as is — e.g. an http server must never
 * inherit a session that may have been issued over https (see the apps' `legacyServerStorageKey`).
 */
export function withLegacyTokenStorage(storage: TokenStorage, legacy: TokenStorage | null | undefined): TokenStorage {
  if (!legacy) return storage;
  const migrated: TokenStorage = {
    async load() {
      const current = await storage.load();
      if (current) return current;
      const old = await legacy.load().catch(() => null);
      if (!old) return null;
      try {
        await storage.save(old);
        await legacy.clear().catch(() => undefined);
      } catch {
        // Keep the legacy entry when the new one cannot be written (the next launch tries again).
      }
      return old;
    },
    save: (tokens) => storage.save(tokens),
    async clear() {
      await storage.clear();
      await legacy.clear().catch(() => undefined);
    },
  };
  if (storage.subscribe) migrated.subscribe = storage.subscribe.bind(storage);
  if (storage.mayHaveSession) migrated.mayHaveSession = storage.mayHaveSession.bind(storage);
  return migrated;
}

/**
 * The api-client `TokenStore` used by `createAppClient`: answers synchronously from memory and writes through
 * to a `TokenStorage`. The first `get()` waits for the persisted tokens to load. Writes are serialised so the
 * storage always ends up holding the newest tokens, even when a refresh and a profile switch overlap.
 */
export class PersistentTokenStore implements TokenStore {
  private tokens: StoredTokens = EMPTY_TOKENS;
  private hydrating: Promise<StoredTokens> | null = null;
  private hydrated = false;
  private writes: Promise<void> = Promise.resolve();

  constructor(readonly storage: TokenStorage) {}

  get(): StoredTokens | Promise<StoredTokens> {
    return this.hydrated ? this.tokens : this.hydrate();
  }

  /** Loads the persisted tokens once (later calls return the in-memory copy). */
  hydrate(): Promise<StoredTokens> {
    if (this.hydrated) return Promise.resolve(this.tokens);
    this.hydrating ??= this.storage
      .load()
      .catch(() => null)
      .then((stored) => {
        // A sign-in that finished while loading wins over what was on disk.
        if (!this.hydrated) {
          this.tokens = stored ?? EMPTY_TOKENS;
          this.hydrated = true;
        }
        return this.tokens;
      });
    return this.hydrating;
  }

  set(tokens: StoredTokens): Promise<void> {
    const next: StoredTokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    this.tokens = next;
    this.hydrated = true;
    return this.enqueue(() => this.storage.save(next));
  }

  clear(): Promise<void> {
    this.tokens = EMPTY_TOKENS;
    this.hydrated = true;
    return this.enqueue(() => this.storage.clear());
  }

  /** Forget the in-memory tokens without touching storage (another tab already cleared it). */
  forget(): void {
    this.tokens = EMPTY_TOKENS;
    this.hydrated = true;
  }

  /** Re-read storage (another tab signed in). */
  reload(): Promise<StoredTokens> {
    this.hydrated = false;
    this.hydrating = null;
    return this.hydrate();
  }

  private enqueue(write: () => Promise<void>): Promise<void> {
    // A failing keychain write must not break the session in memory; the next write retries.
    this.writes = this.writes.then(write).catch(() => undefined);
    return this.writes;
  }
}
