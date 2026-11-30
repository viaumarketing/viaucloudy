import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/fakeServer';
import { createLocalStorageTokenStorage, createWebTokenStorage } from '../web';
import {
  createMemoryTokenStorage,
  createSecureStoreTokenStorage,
  parseStoredTokens,
  PersistentTokenStore,
  type SecureStoreLike,
  type TokenStorage,
  withLegacyTokenStorage,
} from './tokenStorage';

function fakeSecureStore() {
  const items = new Map<string, string>();
  const store: SecureStoreLike<{ keychainAccessible?: number }> & { items: Map<string, string> } = {
    items,
    getItemAsync: vi.fn(async (key: string) => items.get(key) ?? null),
    setItemAsync: vi.fn(async (key: string, value: string) => void items.set(key, value)),
    deleteItemAsync: vi.fn(async (key: string) => void items.delete(key)),
  };
  return store;
}

describe('token storages', () => {
  it('memory storage round-trips', async () => {
    const storage = createMemoryTokenStorage();
    await expect(storage.load()).resolves.toBeNull();
    await storage.save({ accessToken: 'a', refreshToken: 'r' });
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    await storage.clear();
    await expect(storage.load()).resolves.toBeNull();
  });

  it('secure-store storage writes JSON under its key with the given options', async () => {
    const secure = fakeSecureStore();
    const storage = createSecureStoreTokenStorage(secure, { options: { keychainAccessible: 1 } });
    await storage.save({ accessToken: 'a', refreshToken: 'r' });
    expect(secure.setItemAsync).toHaveBeenCalledWith(
      'viaucloudy.session',
      '{"accessToken":"a","refreshToken":"r"}',
      { keychainAccessible: 1 },
    );
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    await storage.clear();
    expect(secure.items.size).toBe(0);
  });

  it('discards corrupt secure-store data', async () => {
    const secure = fakeSecureStore();
    secure.items.set('viaucloudy.session', '{not json');
    await expect(createSecureStoreTokenStorage(secure).load()).resolves.toBeNull();
    expect(secure.deleteItemAsync).toHaveBeenCalled();
    expect(parseStoredTokens('{"accessToken":1}')).toBeNull();
    expect(parseStoredTokens('null')).toBeNull();
  });

  it('localStorage storage (TV web apps) round-trips and follows other windows', async () => {
    const storage = createLocalStorageTokenStorage({ key: 'test.session' });
    await storage.save({ accessToken: null, refreshToken: 'r' });
    expect(localStorage.getItem('test.session')).toBe('{"accessToken":null,"refreshToken":"r"}');
    await expect(storage.load()).resolves.toEqual({ accessToken: null, refreshToken: 'r' });

    const events: string[] = [];
    const off = storage.subscribe!((e) => events.push(e));
    window.dispatchEvent(new StorageEvent('storage', { key: 'test.session', newValue: null }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'x' }));
    off();
    expect(events).toEqual(['cleared']);
    await storage.clear();
    expect(localStorage.getItem('test.session')).toBeNull();
  });

  it('web (cookie mode) storage marks that this browser signed in, without persisting a token', async () => {
    localStorage.clear();
    const storage = createWebTokenStorage({ channelName: false });
    expect(storage.mayHaveSession!()).toBe(false);
    await storage.save({ accessToken: 'secret-access', refreshToken: null });
    expect(storage.mayHaveSession!()).toBe(true);
    expect(localStorage.getItem('viaucloudy.web-session')).toBe('1');
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-access');
    await expect(storage.load()).resolves.toBeNull();
    await storage.clear();
    expect(storage.mayHaveSession!()).toBe(false);
    expect(localStorage.getItem('viaucloudy.web-session')).toBeNull();
  });

  it('web storage answers "maybe" when it has no marker storage or the storage is blocked', async () => {
    expect(createWebTokenStorage({ channelName: false, markerStorage: false }).mayHaveSession!()).toBe(true);
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const storage = createWebTokenStorage({ channelName: false, markerStorage: blocked });
    await expect(storage.save({ accessToken: 'a', refreshToken: null })).resolves.toBeUndefined();
    await expect(storage.clear()).resolves.toBeUndefined();
    expect(storage.mayHaveSession!()).toBe(true);
  });

  it('web (cookie mode) storage persists nothing and broadcasts sign-in/out to other tabs', async () => {
    const tabA = createWebTokenStorage({ channelName: 'vc-test' });
    const tabB = createWebTokenStorage({ channelName: 'vc-test' });
    await tabA.save({ accessToken: 'a', refreshToken: null });
    await expect(tabA.load()).resolves.toBeNull();

    const events: string[] = [];
    const cleared = deferred<void>();
    const off = tabB.subscribe!((event) => {
      events.push(event);
      if (event === 'cleared') cleared.resolve();
    });
    await tabA.clear();
    await cleared.promise;
    off();
    // Delivery is asynchronous; the earlier save may arrive first.
    expect(events.filter((e) => e === 'cleared')).toEqual(['cleared']);
    expect(events.every((e) => e === 'cleared' || e === 'updated')).toBe(true);
  });
});

describe('withLegacyTokenStorage', () => {
  it('moves a session stored under the old key once, then reads the new key', async () => {
    const secure = fakeSecureStore();
    secure.items.set('old', '{"accessToken":"a","refreshToken":"r"}');
    const storage = withLegacyTokenStorage(
      createSecureStoreTokenStorage(secure, { key: 'new' }),
      createSecureStoreTokenStorage(secure, { key: 'old' }),
    );
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    expect([...secure.items.keys()]).toEqual(['new']);
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('prefers the new key, and sign-out clears both', async () => {
    const secure = fakeSecureStore();
    secure.items.set('old', '{"accessToken":"stale","refreshToken":"stale"}');
    secure.items.set('new', '{"accessToken":"a","refreshToken":"r"}');
    const storage = withLegacyTokenStorage(
      createSecureStoreTokenStorage(secure, { key: 'new' }),
      createSecureStoreTokenStorage(secure, { key: 'old' }),
    );
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    await storage.clear();
    expect(secure.items.size).toBe(0);
  });

  it('keeps the legacy entry when the new one cannot be written', async () => {
    const secure = fakeSecureStore();
    secure.items.set('old', '{"accessToken":"a","refreshToken":"r"}');
    const target = createSecureStoreTokenStorage(secure, { key: 'new' });
    const storage = withLegacyTokenStorage(
      { ...target, save: async () => Promise.reject(new Error('keychain locked')) },
      createSecureStoreTokenStorage(secure, { key: 'old' }),
    );
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    expect(secure.items.has('old')).toBe(true);
  });

  it('returns the storage itself without a legacy entry to migrate', () => {
    const storage = createMemoryTokenStorage();
    expect(withLegacyTokenStorage(storage, null)).toBe(storage);
  });
});

describe('PersistentTokenStore', () => {
  it('loads once, then answers from memory', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'a', refreshToken: 'r' });
    const load = vi.spyOn(storage, 'load');
    const store = new PersistentTokenStore(storage);
    await expect(store.get()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
    expect(store.get()).toEqual({ accessToken: 'a', refreshToken: 'r' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('serialises writes so storage ends with the newest tokens', async () => {
    const first = deferred<void>();
    const saved: unknown[] = [];
    const storage: TokenStorage = {
      load: async () => null,
      save: vi.fn(async (tokens) => {
        if (saved.length === 0) await first.promise;
        saved.push(tokens);
      }),
      clear: vi.fn(async () => void saved.push('cleared')),
    };
    const store = new PersistentTokenStore(storage);
    const a = store.set({ accessToken: 'a1', refreshToken: 'r1' });
    const b = store.set({ accessToken: 'a2', refreshToken: 'r2' });
    expect(store.get()).toEqual({ accessToken: 'a2', refreshToken: 'r2' });
    first.resolve();
    await Promise.all([a, b]);
    expect(saved).toEqual([
      { accessToken: 'a1', refreshToken: 'r1' },
      { accessToken: 'a2', refreshToken: 'r2' },
    ]);
    await store.clear();
    expect(saved.at(-1)).toBe('cleared');
  });

  it('a failing keychain write keeps the session in memory', async () => {
    const storage: TokenStorage = {
      load: async () => null,
      save: async () => {
        throw new Error('keychain locked');
      },
      clear: async () => undefined,
    };
    const store = new PersistentTokenStore(storage);
    await expect(store.set({ accessToken: 'a', refreshToken: 'r' })).resolves.toBeUndefined();
    expect(store.get()).toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('a sign-in that finishes while loading wins over the stored tokens', async () => {
    const loading = deferred<{ accessToken: string; refreshToken: string } | null>();
    const storage: TokenStorage = {
      load: () => loading.promise,
      save: async () => undefined,
      clear: async () => undefined,
    };
    const store = new PersistentTokenStore(storage);
    const hydrating = store.get();
    await store.set({ accessToken: 'new', refreshToken: 'new-r' });
    loading.resolve({ accessToken: 'old', refreshToken: 'old-r' });
    await expect(hydrating).resolves.toEqual({ accessToken: 'new', refreshToken: 'new-r' });
  });
});
