import { createAppClient } from '@viaucloudy/app-core';
import { describe, expect, it } from 'vitest';
import { createSessionStorage, sessionStorageKey } from '../src/lib/client';

/**
 * Sessions are kept per exact server URL: a session issued over https must never be sent to the http:// address of
 * the same host (an attacker who blocks https could otherwise collect it after "Change server").
 */

function memoryStorage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const me = {
  user: { id: 'u1', email: 'family@viaucloudy.test', role: 'customer' },
  profile: null,
  subscription: null,
  entitlements: { isStaff: false },
};

function recordingFetch() {
  const requests: Array<{ url: string; authorization: string | null; body: string | null }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(input),
      authorization: headers.get('authorization'),
      body: typeof init?.body === 'string' ? init.body : null,
    });
    if (String(input).endsWith('/api/v1/auth/me')) return Response.json(me);
    return Response.json({ error: { code: 'unauthorized', message: 'Sign in' } }, { status: 401 });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

const identity = { platform: 'tizen' as const, deviceName: 'Test TV' };
const TOKENS = JSON.stringify({ accessToken: 'access-https', refreshToken: 'refresh-https' });

describe('per-origin TV sessions', () => {
  it('stores https and http of one host under different keys', () => {
    expect(sessionStorageKey('https://watch.example.test')).not.toBe(sessionStorageKey('http://watch.example.test'));
  });

  it('does not send a session saved for https://host to http://host', async () => {
    const storage = memoryStorage();
    await createSessionStorage('https://watch.example.test', storage).save(JSON.parse(TOKENS));
    // An older version's scheme-less entry is not inherited by http either.
    storage.setItem('viaucloudy.session.watch.example.test', TOKENS);

    const { fetch, requests } = recordingFetch();
    const { session } = createAppClient({
      baseUrl: 'http://watch.example.test',
      identity,
      fetch,
      storage: createSessionStorage('http://watch.example.test', storage),
    });
    await expect(session.bootstrap()).resolves.toMatchObject({ status: 'signedOut' });
    expect(requests.filter((r) => r.authorization !== null)).toEqual([]);
    expect(requests.filter((r) => r.body?.includes('refresh-https'))).toEqual([]);
    // The https session is still there for when the viewer goes back to the https address.
    expect(storage.items.get(sessionStorageKey('https://watch.example.test'))).toBe(TOKENS);
  });

  it('moves an older version’s scheme-less session to an https server', async () => {
    const storage = memoryStorage({ 'viaucloudy.session.watch.example.test': TOKENS });
    const { fetch, requests } = recordingFetch();
    const { session } = createAppClient({
      baseUrl: 'https://watch.example.test',
      identity,
      fetch,
      storage: createSessionStorage('https://watch.example.test', storage),
    });
    await expect(session.bootstrap()).resolves.toMatchObject({ status: 'signedIn' });
    expect(requests).toEqual([
      { url: 'https://watch.example.test/api/v1/auth/me', authorization: 'Bearer access-https', body: null },
    ]);
    expect([...storage.items.keys()]).toEqual([sessionStorageKey('https://watch.example.test')]);
  });
});
