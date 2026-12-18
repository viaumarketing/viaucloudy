import { QueryClient, useMutation } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiError, createApiClient } from '@vyntrix/api-client';
import { RESTRICTED_PROFILE_DETAILS, type Me, type Profile } from '@vyntrix/contracts';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { apiError, deferred, FakeServer, networkFailure } from '../../test/fakeServer';
import { IDS, kidsProfile, makeJwt, makeMe, makeProfile, makeTokens } from '../../test/fixtures';
import { BASE_URL, setup } from '../../test/setup';
import { useApi, useSessionStore, VyntrixProvider } from '../client/context';
import { queryKeys } from '../query/keys';
import { useDevices, useProfiles, useUpdateProfile } from '../query/account';
import { useHome } from '../query/catalog';
import { leaveProfileOnProfileRequired } from './profileRequired';
import type { SessionStore } from './store';
import { createMemoryTokenStorage } from './tokenStorage';
import { readAccessTokenIdentity } from './tokenClaims';
import { deriveSession } from './state';
import { useSession, useSignIn } from './hooks';

describe('bootstrap — web cookie mode', () => {
  it('refreshes via the cookie, then loads /auth/me', async () => {
    const me = makeMe();
    const { session, server } = setup({ me, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedIn', me });

    const [refresh] = server.callsTo('POST', '/auth/refresh');
    expect(refresh!.body).toEqual({});
    expect(refresh!.headers['x-client']).toBe('web');
    expect(refresh!.credentials).toBe('include');
    expect(server.callsTo('GET', '/auth/me')[0]!.headers.authorization).toBe('Bearer access-1');
  });

  it('is signed out when there is no valid cookie', async () => {
    const server = new FakeServer().on('POST', '/auth/refresh', apiError(401, 'unauthorized'));
    const { session } = setup({ server, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    expect(server.callsTo('GET', '/auth/me')).toHaveLength(0);
  });

  it('does not ask the server when the storage knows this browser holds no session cookie', async () => {
    const server = new FakeServer();
    const storage = { ...createMemoryTokenStorage(), mayHaveSession: () => false };
    const { session } = setup({ server, storage, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(0);
  });

  it('asks the server when the storage cannot tell (mayHaveSession throws)', async () => {
    const me = makeMe();
    const storage = {
      ...createMemoryTokenStorage(),
      mayHaveSession: () => {
        throw new Error('SecurityError');
      },
    };
    const { session } = setup({ me, storage, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedIn', me });
  });

  describe('with the web storage marker', () => {
    const markerStore = () => {
      const markers = new Map<string, string>();
      return {
        markers,
        markerStorage: {
          getItem: (key: string) => markers.get(key) ?? null,
          setItem: (key: string, value: string) => void markers.set(key, value),
          removeItem: (key: string) => void markers.delete(key),
        },
      };
    };

    it('refreshes on the visits after a sign-in, and no longer after signing out', async () => {
      const { createWebTokenStorage } = await import('../web');
      const { markers, markerStorage } = markerStore();
      const me = makeMe();
      let cookie = false;
      const server = new FakeServer()
        .on('POST', '/auth/login', () => {
          cookie = true;
          return makeTokens({ refreshToken: undefined, profileId: null });
        })
        .on('POST', '/auth/refresh', () =>
          cookie ? makeTokens({ refreshToken: undefined }) : apiError(401, 'unauthorized'),
        )
        .on('GET', '/auth/me', me)
        .on('POST', '/auth/logout', () => {
          cookie = false;
          return { ok: true };
        });
      const visit = () =>
        setup({
          server,
          storage: createWebTokenStorage({ channelName: false, markerStorage }),
          bootstrap: false,
        });
      const refreshes = () => server.callsTo('POST', '/auth/refresh').length;

      const first = visit();
      await expect(first.session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
      expect(refreshes()).toBe(0);
      await first.session.signIn({ email: 'member@example.test', password: 'secret-password' });
      expect(markers.get('vyntrix.web-session')).toBe('1');

      const second = visit();
      await expect(second.session.bootstrap()).resolves.toEqual({ status: 'signedIn', me });
      expect(refreshes()).toBe(1);
      await second.session.signOut();
      expect(markers.size).toBe(0);

      const third = visit();
      await expect(third.session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
      expect(refreshes()).toBe(1);
    });

    it('drops the marker when the server rejects the cookie (expired, or revoked on another device)', async () => {
      const { createWebTokenStorage } = await import('../web');
      const { markers, markerStorage } = markerStore();
      markers.set('vyntrix.web-session', '1');
      const server = new FakeServer().on('POST', '/auth/refresh', apiError(401, 'unauthorized'));
      const visit = () =>
        setup({
          server,
          storage: createWebTokenStorage({ channelName: false, markerStorage }),
          bootstrap: false,
        });

      await expect(visit().session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
      expect(markers.size).toBe(0);
      await expect(visit().session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
    });

    it('keeps the marker when the server is unreachable', async () => {
      const { createWebTokenStorage } = await import('../web');
      const { markers, markerStorage } = markerStore();
      markers.set('vyntrix.web-session', '1');
      const server = new FakeServer().on('POST', '/auth/refresh', networkFailure);
      const { session } = setup({
        server,
        storage: createWebTokenStorage({ channelName: false, markerStorage }),
        bootstrap: false,
      });
      expect((await session.bootstrap()).status).toBe('error');
      expect(markers.get('vyntrix.web-session')).toBe('1');
    });

    it('keeps the marker, and retries, when the refresh fails without being rejected (5xx, 429, other 4xx)', async () => {
      const { createWebTokenStorage } = await import('../web');
      for (const [status, code] of [
        [404, 'not_found'],
        [400, 'validation_error'],
        [408, 'http_error'],
        [429, 'rate_limited'],
        [503, 'service_unavailable'],
      ] as const) {
        const { markers, markerStorage } = markerStore();
        markers.set('vyntrix.web-session', '1');
        const server = new FakeServer().once('POST', '/auth/refresh', apiError(status, code));
        const { session } = setup({
          server,
          storage: createWebTokenStorage({ channelName: false, markerStorage }),
          bootstrap: false,
        });
        expect((await session.bootstrap()).status, `${status}`).toBe('error');
        expect(markers.get('vyntrix.web-session'), `${status}`).toBe('1');
        server.on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined })).on('GET', '/auth/me', makeMe());
        expect((await session.bootstrap()).status, `${status}`).toBe('signedIn');
      }
    });

    it('drops the marker when the account was disabled (403 account_disabled)', async () => {
      const { createWebTokenStorage } = await import('../web');
      const { markers, markerStorage } = markerStore();
      markers.set('vyntrix.web-session', '1');
      const server = new FakeServer().on('POST', '/auth/refresh', apiError(403, 'account_disabled'));
      const { session } = setup({
        server,
        storage: createWebTokenStorage({ channelName: false, markerStorage }),
        bootstrap: false,
      });
      await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
      expect(markers.size).toBe(0);
    });
  });

  it('reports an unreachable server as `error` and recovers on retry', async () => {
    const server = new FakeServer().once('POST', '/auth/refresh', networkFailure);
    const { session } = setup({ server, bootstrap: false });
    const failed = await session.bootstrap();
    expect(failed.status).toBe('error');

    const me = makeMe();
    server.on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined })).on('GET', '/auth/me', me);
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedIn', me });
  });

  it('shares one run between concurrent calls and is a no-op afterwards', async () => {
    const { session, server } = setup({ me: makeMe(), bootstrap: false });
    await Promise.all([session.bootstrap(), session.bootstrap()]);
    await session.bootstrap();
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
  });

  it('bootstraps from the provider on mount', async () => {
    const { wrapper } = setup({ me: makeMe() });
    const { result } = renderHook(() => useSession(), { wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('signedIn'));
    expect(result.current.profileId).toBe(IDS.adult);
  });
});

describe('bootstrap — native token mode', () => {
  it('uses a stored refresh token, persisting the rotated one', async () => {
    const storage = createMemoryTokenStorage({ accessToken: null, refreshToken: 'stored-refresh' });
    const me = makeMe();
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ accessToken: 'fresh', refreshToken: 'rotated' }))
      .on('GET', '/auth/me', me);
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });

    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedIn', me });
    expect(server.callsTo('POST', '/auth/refresh')[0]!.body).toEqual({ refreshToken: 'stored-refresh' });
    expect(server.callsTo('POST', '/auth/refresh')[0]!.headers['x-client']).toBeUndefined();
    await expect(storage.load()).resolves.toEqual({ accessToken: 'fresh', refreshToken: 'rotated' });
  });

  it('goes straight to /auth/me with a stored access token', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'stored-access', refreshToken: 'r' });
    const server = new FakeServer().on('GET', '/auth/me', makeMe());
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });
    expect((await session.bootstrap()).status).toBe('signedIn');
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(0);
    expect(server.callsTo('GET', '/auth/me')[0]!.headers.authorization).toBe('Bearer stored-access');
  });

  it('signs out and clears storage when the stored session was revoked', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'expired', refreshToken: 'revoked' });
    const server = new FakeServer()
      .on('GET', '/auth/me', apiError(401, 'unauthorized'))
      .on('POST', '/auth/refresh', apiError(401, 'unauthorized'));
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    await expect(storage.load()).resolves.toBeNull();
  });

  it('keeps the tokens when the refresh fails offline', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'expired', refreshToken: 'still-valid' });
    const server = new FakeServer()
      .on('GET', '/auth/me', apiError(401, 'unauthorized'))
      .on('POST', '/auth/refresh', networkFailure);
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });
    expect((await session.bootstrap()).status).toBe('error');
    await expect(storage.load()).resolves.toEqual({ accessToken: 'expired', refreshToken: 'still-valid' });
  });

  it('keeps the stored sign-in when the refresh is answered 502/503 (server restarting behind a proxy)', async () => {
    const expired = makeJwt({ jti: 'expired' });
    const fresh = makeJwt({ jti: 'fresh' });
    const storage = createMemoryTokenStorage({ accessToken: expired, refreshToken: 'still-valid' });
    const server = new FakeServer()
      .on('GET', '/auth/me', apiError(401, 'unauthorized'))
      .once('POST', '/auth/refresh', apiError(502, 'http_error'))
      .once('POST', '/auth/refresh', apiError(503, 'service_unavailable'));
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });
    expect((await session.bootstrap()).status).toBe('error');
    await expect(storage.load()).resolves.toEqual({ accessToken: expired, refreshToken: 'still-valid' });
    expect((await session.bootstrap()).status).toBe('error');

    server
      .on('POST', '/auth/refresh', makeTokens({ accessToken: fresh, refreshToken: 'rotated' }))
      .on('GET', '/auth/me', (req) =>
        req.headers.authorization === `Bearer ${fresh}` ? makeMe() : apiError(401, 'unauthorized'),
      );
    expect((await session.bootstrap()).status).toBe('signedIn');
  });

  it('is signed out without any request when nothing is stored', async () => {
    const server = new FakeServer();
    const { session } = setup({ server, cookie: false, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    expect(server.calls).toHaveLength(0);
  });
});

describe('bootstrap — /auth/me answered with an error', () => {
  it('keeps the stored sign-in when /auth/me is refused with another error than a rejection (429, other 4xx)', async () => {
    const stored = makeJwt({ jti: 'stored' });
    for (const cookie of [false, true]) {
      for (const [status, code] of [
        [429, 'rate_limited'],
        [404, 'not_found'],
        [409, 'conflict'],
        [400, 'validation_error'],
        [403, 'forbidden'],
      ] as const) {
        const label = `${cookie ? 'cookie' : 'token'} mode, ${status}`;
        const storage = createMemoryTokenStorage(cookie ? null : { accessToken: stored, refreshToken: 'r0' });
        const server = new FakeServer()
          .on('POST', '/auth/refresh', makeTokens({ accessToken: stored, refreshToken: undefined }))
          .once('GET', '/auth/me', apiError(status, code));
        const { session } = setup({ server, storage, cookie, bootstrap: false });
        expect((await session.bootstrap()).status, label).toBe('error');
        await expect(storage.load(), label).resolves.toMatchObject({ accessToken: stored });
        server.on('GET', '/auth/me', makeMe());
        expect((await session.bootstrap()).status, label).toBe('signedIn');
      }
    }
  });

  it('signs out at startup when /auth/me answers 403 account_disabled', async () => {
    const storage = createMemoryTokenStorage({ accessToken: makeJwt({ jti: 'stored' }), refreshToken: 'r0' });
    const server = new FakeServer().on('GET', '/auth/me', apiError(403, 'account_disabled'));
    const { session } = setup({ server, storage, cookie: false, bootstrap: false });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    await expect(storage.load()).resolves.toBeNull();
  });
});

describe('sign in / sign up / sign out', () => {
  it('signs in with the client identity as device and loads me', async () => {
    const me = makeMe({ profile: null });
    const server = new FakeServer()
      .on('POST', '/auth/refresh', apiError(401, 'unauthorized'))
      .on('POST', '/auth/login', makeTokens({ refreshToken: undefined, profileId: null }))
      .on('GET', '/auth/me', me);
    const { session, wrapper } = setup({ server });
    const { result } = renderHook(() => ({ view: useSession(), signIn: useSignIn() }), { wrapper });
    await waitFor(() => expect(result.current.view.status).toBe('signedOut'));

    await act(() =>
      result.current.signIn.mutateAsync({ email: 'robin@example.test', password: 'hunter22!' }),
    );
    expect(server.callsTo('POST', '/auth/login')[0]!.body).toEqual({
      email: 'robin@example.test',
      password: 'hunter22!',
      device: { name: 'Test browser', platform: 'web' },
    });
    expect(result.current.view).toMatchObject({
      status: 'signedIn',
      needsProfile: true,
      profileId: null,
      isEntitled: true,
    });
    expect(session.getSnapshot()).toEqual({ status: 'signedIn', me });
  });

  it('rejects a wrong password and stays signed out', async () => {
    const server = new FakeServer().on('POST', '/auth/login', apiError(401, 'invalid_credentials'));
    const { session } = setup({ server, bootstrap: false });
    await expect(session.signIn({ email: 'a@b.test', password: 'nope' })).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    expect(session.getSnapshot().status).toBe('loading');
  });

  it('signs up (register) and signs in', async () => {
    const server = new FakeServer()
      .on('POST', '/auth/register', makeTokens())
      .on('GET', '/auth/me', makeMe());
    const { session } = setup({ server, bootstrap: false });
    await session.signUp({ email: 'new@example.test', password: 'long-enough', displayName: 'Nova' });
    expect(server.callsTo('POST', '/auth/register')[0]!.body).toMatchObject({
      email: 'new@example.test',
      displayName: 'Nova',
    });
    expect(session.getSnapshot().status).toBe('signedIn');
  });

  it('sends the invite code with the sign-up (and leaves it out without one)', async () => {
    const server = new FakeServer()
      .on('POST', '/auth/register', makeTokens())
      .on('GET', '/auth/me', makeMe());
    const { session } = setup({ server, bootstrap: false });
    await session.signUp({ email: 'a@example.test', password: 'long-enough', inviteCode: 'abc-123_XYZ' });
    await session.signUp({ email: 'b@example.test', password: 'long-enough' });
    const [withCode, without] = server.callsTo('POST', '/auth/register');
    expect(withCode!.body).toMatchObject({ email: 'a@example.test', inviteCode: 'abc-123_XYZ' });
    expect(without!.body).not.toHaveProperty('inviteCode');
  });

  it('signs out at once, revokes the session and clears tokens and the query cache', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'a', refreshToken: 'r' });
    const logout = deferred<unknown>();
    const server = new FakeServer()
      .on('GET', '/auth/me', makeMe())
      .on('POST', '/auth/logout', () => logout.promise);
    const { session, wrapper, queryClient, api } = setup({ server, storage, cookie: false });
    renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(session.getSnapshot().status).toBe('signedIn'));
    queryClient.setQueryData(queryKeys.account.devices(), []);

    const done = session.signOut();
    expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' });
    expect(queryClient.getQueryData(queryKeys.account.devices())).toBeUndefined();
    logout.resolve({ ok: true });
    await done;
    expect(server.callsTo('POST', '/auth/logout')[0]!.headers.authorization).toBe('Bearer a');
    await expect(storage.load()).resolves.toBeNull();
    expect(await api.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });
  });

  it('a sign-in started while the sign-out is still revoking keeps its tokens', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'old', refreshToken: 'old-r' });
    const logout = deferred<unknown>();
    const server = new FakeServer()
      .on('GET', '/auth/me', makeMe())
      .on('POST', '/auth/logout', () => logout.promise)
      .on('POST', '/auth/login', makeTokens({ accessToken: 'new', refreshToken: 'new-r' }));
    const { session, api } = setup({ server, storage, cookie: false, bootstrap: false });
    await session.bootstrap();

    const signingOut = session.signOut();
    const signingIn = session.signIn({ email: 'robin@example.test', password: 'hunter22!' });
    await waitFor(() => expect(server.callsTo('POST', '/auth/logout')).toHaveLength(1));
    // The login waits: the logout clears the stored tokens when it settles.
    expect(server.callsTo('POST', '/auth/login')).toHaveLength(0);
    logout.resolve({ ok: true });
    await Promise.all([signingOut, signingIn]);

    expect(session.getSnapshot().status).toBe('signedIn');
    expect(await api.http.tokens.get()).toEqual({ accessToken: 'new', refreshToken: 'new-r' });
    await expect(storage.load()).resolves.toEqual({ accessToken: 'new', refreshToken: 'new-r' });
    expect(server.callsTo('GET', '/auth/me').at(-1)!.headers.authorization).toBe('Bearer new');
  });

  it('a slow /auth/me never resurrects a signed-out session', async () => {
    const me = deferred<unknown>();
    const server = new FakeServer()
      .on('POST', '/auth/login', makeTokens())
      .on('GET', '/auth/me', () => me.promise)
      .on('POST', '/auth/logout', { ok: true });
    const { session } = setup({ server, bootstrap: false });
    const signingIn = session.signIn({ email: 'a@b.test', password: 'x' });
    await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(1));
    await session.signOut();
    me.resolve(makeMe());
    await signingIn;
    expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' });
  });
});

describe('session expiry', () => {
  it('signs out and clears the cache when a refresh is rejected', async () => {
    // Bootstrap refreshes fine; afterwards the access token is rejected and the cookie was revoked.
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('POST', '/auth/refresh', apiError(401, 'unauthorized'))
      .on('GET', '/auth/me', makeMe())
      .on('GET', '/devices', apiError(401, 'unauthorized'));
    const { session, wrapper, queryClient } = setup({ server });
    queryClient.setQueryData(queryKeys.public.legal(), { operatorName: null, contactEmail: null, terms: { markdown: null, url: null }, privacy: { markdown: null, url: null } });
    const { result } = renderHook(() => ({ session: useSession(), devices: useDevices() }), { wrapper });

    await waitFor(() => expect(result.current.session.status).toBe('signedOut'));
    expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'expired' });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2);
    expect(queryClient.getQueryData(queryKeys.public.legal())).toBeUndefined();
  });

  it('a mutation hitting a revoked session signs out a provider-created store too', async () => {
    // An api-client built without createAppClient: only the query binding sees the 401.
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('POST', '/auth/refresh', apiError(401, 'unauthorized'))
      .on('GET', '/auth/me', makeMe())
      .on('DELETE', '/devices/:id', apiError(401, 'unauthorized'));
    const api = createApiClient({
      baseUrl: BASE_URL,
      identity: { platform: 'web', deviceName: 'Test browser' },
      cookieRefresh: true,
      fetch: server.fetch,
    });
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children?: ReactNode }) => (
      <VyntrixProvider api={api} queryClient={queryClient}>
        {children}
      </VyntrixProvider>
    );
    const { result } = renderHook(
      () => {
        const client = useApi();
        return {
          session: useSession(),
          store: useSessionStore(),
          revoke: useMutation({ mutationFn: (id: string) => client.devices.revoke(id) }),
        };
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.session.status).toBe('signedIn'));
    await act(() => result.current.revoke.mutateAsync(IDS.device).catch(() => undefined));
    await waitFor(() => expect(result.current.session.status).toBe('signedOut'));
    expect(result.current.store.getSnapshot()).toEqual({ status: 'signedOut', reason: 'expired' });
  });

  it('survives a transparent refresh answered 503 while signed in', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'a', refreshToken: 'r' });
    const server = new FakeServer()
      .once('GET', '/auth/me', makeMe())
      .on('GET', '/devices', apiError(401, 'unauthorized'))
      .on('POST', '/auth/refresh', apiError(503, 'service_unavailable'));
    const { session, wrapper } = setup({ server, storage, cookie: false });
    const { result } = renderHook(() => ({ view: useSession(), devices: useDevices() }), { wrapper });
    await waitFor(() => expect(result.current.devices.isError).toBe(true));
    await act(() => session.handleSessionExpired());
    expect(result.current.view.status).toBe('signedIn');
    await expect(storage.load()).resolves.toEqual({ accessToken: 'a', refreshToken: 'r' });
  });

  it('survives a refresh that fails because the network dropped', async () => {
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('POST', '/auth/refresh', networkFailure)
      .on('GET', '/auth/me', makeMe())
      .on('GET', '/devices', apiError(401, 'unauthorized'));
    const { session, wrapper } = setup({ server });
    const { result } = renderHook(() => useDevices(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    await session.handleSessionExpired();
    expect(session.getSnapshot().status).toBe('signedIn');
  });
});

describe('profile selection', () => {
  async function signedIn() {
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('GET', '/auth/me', makeMe());
    const ctx = setup({ server });
    renderHook(() => useSession(), { wrapper: ctx.wrapper });
    await waitFor(() => expect(ctx.session.getSnapshot().status).toBe('signedIn'));
    return ctx;
  }

  it('surfaces PIN problems as results', async () => {
    const { session, server } = await signedIn();
    server.once('POST', '/auth/profile', apiError(403, 'profile_pin_required'));
    server.once('POST', '/auth/profile', apiError(403, 'invalid_pin'));
    server.once('POST', '/auth/profile', apiError(429, 'rate_limited'));
    await expect(session.selectProfile(IDS.kids)).resolves.toEqual({ ok: false, reason: 'pin_required' });
    await expect(session.selectProfile(IDS.kids, { pin: '0000' })).resolves.toEqual({
      ok: false,
      reason: 'invalid_pin',
    });
    // A 429 also carries the API error: its message says which limit (and the wait, see rateLimitMessage).
    await expect(session.selectProfile(IDS.kids, { pin: '0001' })).resolves.toMatchObject({
      ok: false,
      reason: 'rate_limited',
      error: { status: 429, code: 'rate_limited' },
    });
    expect(server.callsTo('POST', '/auth/profile').map((c) => c.body)).toEqual([
      { profileId: IDS.kids },
      { profileId: IDS.kids, pin: '0000' },
      { profileId: IDS.kids, pin: '0001' },
    ]);
    expect(deriveSession(session.getSnapshot()).profileId).toBe(IDS.adult);
  });

  it('rejects other failures', async () => {
    const { session, server } = await signedIn();
    server.once('POST', '/auth/profile', apiError(404, 'not_found'));
    await expect(session.selectProfile(IDS.kids)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('switches profile, stores the new token and drops profile-scoped caches', async () => {
    const { session, server, queryClient, api } = await signedIn();
    queryClient.setQueryData(queryKeys.profile.home(IDS.adult), { billboard: null, rows: [] });
    queryClient.setQueryData(queryKeys.account.profiles(), []);
    const kidsMe = makeMe({ profile: kidsProfile() });
    server.once(
      'POST',
      '/auth/profile',
      makeTokens({ accessToken: 'kids-token', refreshToken: undefined, profileId: IDS.kids }),
    );
    server.on('GET', '/auth/me', kidsMe);

    await expect(session.selectProfile(IDS.kids, { pin: '1234' })).resolves.toEqual({ ok: true, me: kidsMe });
    expect(deriveSession(session.getSnapshot())).toMatchObject({ profileId: IDS.kids, isKidsProfile: true });
    expect((await api.http.tokens.get()).accessToken).toBe('kids-token');
    expect(queryClient.getQueryData(queryKeys.profile.home(IDS.adult))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.account.profiles())).toEqual([]);
  });

  it('falls back to the profile picker when the switch succeeded but /auth/me failed', async () => {
    const { session, server, queryClient } = await signedIn();
    queryClient.setQueryData(queryKeys.profile.home(IDS.adult), { billboard: null, rows: [] });
    server.once('POST', '/auth/profile', makeTokens({ refreshToken: undefined, profileId: IDS.kids }));
    server.once('GET', '/auth/me', networkFailure);

    await expect(session.selectProfile(IDS.kids)).rejects.toBeInstanceOf(TypeError);
    // The token is the kids profile's now: the adult profile must not stay active (nor its caches).
    expect(deriveSession(session.getSnapshot())).toMatchObject({
      status: 'signedIn',
      needsProfile: true,
      profileId: null,
    });
    expect(queryClient.getQueryData(queryKeys.profile.home(IDS.adult))).toBeUndefined();
  });

  describe('a profile picked in another tab (shared cookie session)', () => {
    async function adultTab() {
      const server = new FakeServer()
        .once(
          'POST',
          '/auth/refresh',
          makeTokens({ accessToken: makeJwt({ pid: IDS.adult }), refreshToken: undefined }),
        )
        .on('GET', '/auth/me', makeMe())
        .on('GET', '/catalog/home', (req) =>
          req.headers.authorization === `Bearer ${makeJwt({ pid: IDS.adult })}`
            ? { billboard: null, rows: [] }
            : apiError(401, 'unauthorized'),
        );
      const ctx = setup({ server });
      const view = renderHook(() => ({ session: useSession(), home: useHome() }), { wrapper: ctx.wrapper });
      await waitFor(() => expect(view.result.current.home.isSuccess).toBe(true));
      return { ...ctx, view };
    }

    it('goes back to “Who’s watching?” when this tab’s refresh brings another profile', async () => {
      const { server, queryClient, view } = await adultTab();
      // Tab B picked the kids profile; this tab's access token expired: the refresh carries `pid: kids`.
      server.on(
        'POST',
        '/auth/refresh',
        makeTokens({ accessToken: makeJwt({ pid: IDS.kids }), refreshToken: undefined }),
      );
      server.on('GET', '/catalog/home', (req) =>
        req.headers.authorization === `Bearer ${makeJwt({ pid: IDS.kids })}`
          ? { billboard: null, rows: [{ id: 'kids-row' }] }
          : apiError(401, 'unauthorized'),
      );
      await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.profile.all }));

      await waitFor(() => expect(view.result.current.session.needsProfile).toBe(true));
      // The kids catalog never lands in the adult profile's cache.
      expect(queryClient.getQueryData(queryKeys.profile.home(IDS.adult))).toBeUndefined();
      expect(server.callsTo('GET', '/auth/me')).toHaveLength(1);
    });

    it('a selection in this tab is not mistaken for drift', async () => {
      const { server, session } = await adultTab();
      server.once(
        'POST',
        '/auth/profile',
        makeTokens({ accessToken: makeJwt({ pid: IDS.kids }), refreshToken: undefined, profileId: IDS.kids }),
      );
      server.on('GET', '/auth/me', makeMe({ profile: kidsProfile() }));
      server.on('GET', '/catalog/home', { billboard: null, rows: [] });
      const states: Array<string | null> = [];
      const unsubscribe = session.subscribe(() =>
        states.push(deriveSession(session.getSnapshot()).profileId),
      );
      await act(() => session.selectProfile(IDS.kids));
      unsubscribe();
      expect(states).toEqual([IDS.kids]);
    });

    it('another account in the tokens reloads me (and clears the cache)', async () => {
      const { server, session, queryClient } = await adultTab();
      queryClient.setQueryData(queryKeys.account.devices(), [{ id: 'old-account-device' }]);
      server.on(
        'GET',
        '/auth/me',
        makeMe({ user: { ...makeMe().user, id: IDS.otherUser, email: 'sam@example.test' } }),
      );
      act(() =>
        session.handleTokens({
          accessToken: makeJwt({ sub: IDS.otherUser, pid: IDS.adult }),
          refreshToken: null,
        }),
      );
      await waitFor(() => expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser));
      expect(queryClient.getQueryData(queryKeys.account.devices())).toBeUndefined();
    });
  });

  describe('answered after a newer sign-out, sign-in or selection (token mode)', () => {
    const adultToken = makeJwt({ pid: IDS.adult, jti: 'adult' });
    const kidsToken = makeJwt({ pid: IDS.kids, jti: 'kids' });
    const noneToken = makeJwt({ pid: null, jti: 'none' });
    const bea = makeMe({
      user: { ...makeMe().user, id: IDS.otherUser, email: 'bea@example.test', displayName: 'Bea' },
      profile: null,
    });
    const beaToken = makeJwt({ sub: IDS.otherUser, pid: null, jti: 'bea-login' });
    const meFor: Record<string, Me> = {
      [adultToken]: makeMe(),
      [kidsToken]: makeMe({ profile: kidsProfile() }),
      [noneToken]: makeMe({ profile: null }),
      [beaToken]: bea,
    };

    /** Signed in with `noneToken` (no profile yet); `GET /x` answers the authorization it was sent with. */
    async function tokenMode(server: FakeServer) {
      server
        .on('GET', '/auth/me', (req) => meFor[req.headers.authorization!.replace('Bearer ', '')]!)
        .on('GET', '/x', (req) => ({ as: req.headers.authorization }));
      const ctx = setup({ server, cookie: false, storage: createMemoryTokenStorage({ accessToken: noneToken, refreshToken: 'rR' }) });
      renderHook(() => useSession(), { wrapper: ctx.wrapper });
      await waitFor(() => expect(ctx.session.getSnapshot()).toEqual({ status: 'signedIn', me: meFor[noneToken] }));
      const sentAs = async () => (await ctx.api.http.request<{ as: string }>('GET', '/x')).as;
      return { ...ctx, sentAs };
    }

    it('after signing out and in as Bea: its tokens are dropped, and Bea’s requests go out as Bea', async () => {
      const answer = deferred<void>();
      const server = new FakeServer()
        .on('POST', '/auth/profile', async () => {
          await answer.promise; // e.g. a stalled mobile connection
          return makeTokens({ accessToken: kidsToken, refreshToken: undefined, profileId: IDS.kids });
        })
        .on('POST', '/auth/logout', { ok: true })
        .on('POST', '/auth/login', makeTokens({ accessToken: beaToken, refreshToken: 'rB', user: bea.user, profileId: null }));
      const { session, api, sentAs } = await tokenMode(server);
      const picking = session.selectProfile(IDS.kids);
      await waitFor(() => expect(server.callsTo('POST', '/auth/profile')).toHaveLength(1));
      await act(() => session.signOut());
      await act(() => session.signIn({ email: 'bea@example.test', password: 'correct horse' }));
      answer.resolve();

      const picked = await act(() => picking);
      expect(await sentAs()).toBe(`Bearer ${beaToken}`);
      expect(await api.http.tokens.get()).toEqual({ accessToken: beaToken, refreshToken: 'rB' });
      expect(session.getSnapshot()).toEqual({ status: 'signedIn', me: bea });
      expect(picked).toEqual({ ok: false, reason: 'superseded' });
      // The dropped selection switched Robin's server session, not Bea's: hers is not refreshed for it.
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(0);
    });

    it('sent while a sign-in was on its way and answered after it stored its tokens: dropped, never mixed with them', async () => {
      // Robin signs in again (a new server session) while the earlier session's selection is on its way.
      const login = deferred<void>();
      const answer = deferred<void>();
      const loginToken = makeJwt({ pid: null, jti: 'login-2' });
      const resynced = makeJwt({ pid: null, jti: 'login-2-refreshed' });
      meFor[loginToken] = makeMe({ profile: null });
      meFor[resynced] = makeMe({ profile: null });
      const server = new FakeServer()
        .on('POST', '/auth/login', async () => {
          await login.promise;
          return makeTokens({ accessToken: loginToken, refreshToken: 'rN', profileId: null });
        })
        .on('POST', '/auth/profile', async () => {
          await answer.promise; // switches the earlier session to the kids profile
          return makeTokens({ accessToken: kidsToken, refreshToken: undefined, profileId: IDS.kids });
        })
        // The new sign-in's session has no profile selected.
        .on('POST', '/auth/refresh', makeTokens({ accessToken: resynced, refreshToken: 'rN2', profileId: null }));
      const { session, api, sentAs } = await tokenMode(server);
      const signingIn = session.signIn({ email: 'robin@example.test', password: 'correct horse' });
      await waitFor(() => expect(server.callsTo('POST', '/auth/login')).toHaveLength(1));
      const picking = session.selectProfile(IDS.kids); // sent with the earlier session's token
      await waitFor(() => expect(server.callsTo('POST', '/auth/profile')).toHaveLength(1));
      login.resolve();
      await act(() => signingIn);
      answer.resolve();

      await expect(act(() => picking)).resolves.toEqual({ ok: false, reason: 'superseded' });
      // Never the kids access token of the earlier session next to the new sign-in's refresh token (whose refresh
      // would bring the new session's token, without a profile, to a kids screen's request).
      expect(server.callsTo('POST', '/auth/profile')[0]!.headers.authorization).toBe(`Bearer ${noneToken}`);
      expect(await api.http.tokens.get()).toEqual({ accessToken: resynced, refreshToken: 'rN2' });
      expect(await sentAs()).toBe(`Bearer ${resynced}`);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ status: 'signedIn', needsProfile: true, isKidsProfile: false });
    });

    /**
     * Picks adult (its answer held until `adultAnswer` resolves), then kids (answered at once). The server switches
     * its session to a profile when it handles a pick, the adult one before or after the kids one (`adultHandled`);
     * a refresh carries the profile it has selected then. `GET /x` sent with the kids token is answered 401 (expired)
     * once `xAnswer` resolves.
     */
    async function twoPicks(adultHandled: 'first' | 'last') {
      const adultAnswer = deferred<void>();
      const xAnswer = deferred<void>();
      let selected: string | null = null;
      let refreshes = 0;
      const server = new FakeServer()
        .on('POST', '/auth/profile', async (req) => {
          const { profileId } = req.body as { profileId: string };
          if (profileId === IDS.kids) {
            selected = IDS.kids;
            return makeTokens({ accessToken: kidsToken, refreshToken: undefined, profileId: IDS.kids });
          }
          if (adultHandled === 'first') selected = IDS.adult;
          await adultAnswer.promise; // e.g. a stalled connection (TV picker: the other tiles stay pressable)
          if (adultHandled === 'last') selected = IDS.adult;
          return makeTokens({ accessToken: adultToken, refreshToken: undefined, profileId: IDS.adult });
        })
        .on('POST', '/auth/refresh', () => {
          const accessToken = makeJwt({ pid: selected, jti: `refreshed-${++refreshes}` });
          meFor[accessToken] = makeMe({ profile: selected === IDS.kids ? kidsProfile() : selected ? makeProfile() : null });
          return makeTokens({ accessToken, refreshToken: `rR${refreshes}`, profileId: selected });
        });
      const ctx = await tokenMode(server);
      server.on('GET', '/x', async (req) => {
        if (req.headers.authorization !== `Bearer ${kidsToken}`) return { as: req.headers.authorization };
        await xAnswer.promise;
        return apiError(401, 'unauthorized');
      });
      const adult = ctx.session.selectProfile(IDS.adult);
      await waitFor(() => expect(server.callsTo('POST', '/auth/profile')).toHaveLength(1));
      await expect(act(() => ctx.session.selectProfile(IDS.kids))).resolves.toEqual({ ok: true, me: meFor[kidsToken] });
      // A kids screen's request is on its way with the kids token.
      const x = ctx.api.http.request<{ as: string }>('GET', '/x').catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('GET', '/x')).toHaveLength(1));
      adultAnswer.resolve();
      const picked = await act(() => adult);
      xAnswer.resolve();
      const xResult = await x;
      const pidOf = (authorization: string | undefined) =>
        readAccessTokenIdentity(authorization?.replace('Bearer ', ''))?.profileId;
      const sentAs = async () => pidOf((await ctx.api.http.request<{ as: string }>('GET', '/x')).as);
      return { ...ctx, picked, xResult, sentAs, pidOf };
    }

    it('after another selection answered first: the profile picked last keeps its own token', async () => {
      const { session, server, picked, sentAs, pidOf } = await twoPicks('first');
      // The kids screens never browse on the adult profile's token.
      expect(await sentAs()).toBe(IDS.kids);
      expect(server.callsTo('GET', '/x').map((c) => pidOf(c.headers.authorization))).not.toContain(IDS.adult);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ profileId: IDS.kids, isKidsProfile: true });
      expect(picked).toEqual({ ok: false, reason: 'superseded' });
    });

    it('… and the server handled the dropped one last: the session follows the server, back to “Who’s watching?”', async () => {
      const { session, api, server, picked, xResult, pidOf } = await twoPicks('last');
      // The request sent with the kids token is not sent again with the adult profile's (refreshed) token.
      expect(server.callsTo('GET', '/x').map((c) => pidOf(c.headers.authorization))).toEqual([IDS.kids]);
      expect(xResult).toMatchObject({ status: 401 });
      // The server has the adult profile selected now: never the kids screens on its token, and the picker again.
      expect(readAccessTokenIdentity((await api.http.tokens.get()).accessToken)?.profileId).toBe(IDS.adult);
      await waitFor(() => expect(deriveSession(session.getSnapshot())).toMatchObject({ status: 'signedIn', needsProfile: true }));
      expect(picked).toEqual({ ok: false, reason: 'superseded' });
    });

    it('a selection whose /auth/me is still on its way when another one is made does not report success', async () => {
      const adultMe = deferred<void>();
      const server = new FakeServer().on('POST', '/auth/profile', (req) =>
        (req.body as { profileId: string }).profileId === IDS.kids
          ? makeTokens({ accessToken: kidsToken, refreshToken: undefined, profileId: IDS.kids })
          : makeTokens({ accessToken: adultToken, refreshToken: undefined, profileId: IDS.adult }),
      );
      const { session, sentAs } = await tokenMode(server);
      server.on('GET', '/auth/me', async (req) => {
        const token = req.headers.authorization!.replace('Bearer ', '');
        if (token === adultToken) await adultMe.promise;
        return meFor[token]!;
      });
      const adult = session.selectProfile(IDS.adult);
      await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(2));
      await act(() => session.selectProfile(IDS.kids));
      adultMe.resolve();

      // Not `ok: true` with the adult profile's `me`: the caller would open the adult profile's screens.
      await expect(act(() => adult)).resolves.toEqual({ ok: false, reason: 'superseded' });
      expect(deriveSession(session.getSnapshot()).profileId).toBe(IDS.kids);
      expect(await sentAs()).toBe(`Bearer ${kidsToken}`);
    });
  });

  it('keys catalog queries by the active profile', async () => {
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('GET', '/auth/me', makeMe())
      .on('GET', '/catalog/home', { billboard: null, rows: [] });
    const { wrapper, queryClient } = setup({ server });
    const { result } = renderHook(() => useHome(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryCache().find({ queryKey: queryKeys.profile.home(IDS.adult) })).toBeDefined();
  });
});

describe('tokens of another account (cookie mode: another tab of this browser signed in as someone else)', () => {
  const robinToken = makeJwt({ pid: IDS.adult, jti: 'robin' });
  const bea = makeMe({
    user: { ...makeMe().user, id: IDS.otherUser, email: 'bea@example.test', displayName: 'Bea' },
    profile: null,
  });
  const beaToken = makeJwt({ sub: IDS.otherUser, pid: null, jti: 'bea' });
  const beaRefresh = makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null });
  const ticks = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

  /** Robin's session in a tab; the next refresh of this tab brings Bea's token (`api.http.refresh()` runs it). */
  async function robinTab(me = makeMe()) {
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ accessToken: robinToken, refreshToken: undefined }))
      .on('POST', '/auth/refresh', beaRefresh)
      .on('GET', '/auth/me', me);
    const ctx = setup({ server });
    renderHook(() => useSession(), { wrapper: ctx.wrapper });
    await waitFor(() => expect(ctx.session.getSnapshot().status).toBe('signedIn'));
    return ctx;
  }

  const meCallsWith = (server: FakeServer, token: string) =>
    server.callsTo('GET', '/auth/me').filter((c) => c.headers.authorization === `Bearer ${token}`);

  const landingMeanwhile: Array<[string, (session: SessionStore) => unknown]> = [
    // A catalog request sent with Bea's token (no profile selected) is answered profile_required.
    [
      'a profile_required patch',
      (session) => leaveProfileOnProfileRequired(session, new ApiError(403, 'profile_required', 'Select a profile')),
    ],
    // E.g. the checkout page re-reading the plan.
    ['a later /auth/me re-read that fails', (session) => session.refreshMe()],
  ];
  for (const [label, meanwhile] of landingMeanwhile) {
    it(`shows the other account when its /auth/me answer lands after ${label}`, async () => {
      const { server, api, session } = await robinTab();
      const answer = deferred<void>();
      server.once('GET', '/auth/me', async () => {
        await answer.promise;
        return bea;
      });
      server.on('GET', '/auth/me', apiError(503, 'service_unavailable'));
      await act(() => api.http.refresh());
      await waitFor(() => expect(meCallsWith(server, beaToken)).toHaveLength(1));
      await act(async () => {
        await meanwhile(session);
      });
      answer.resolve();
      // Never Robin's screens with Bea's token: the answer that loads Bea is shown, though a newer change landed.
      await waitFor(() => expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser));
      expect((await api.http.tokens.get()).accessToken).toBe(beaToken);
    });
  }

  describe('tokens replaced again while the first /auth/me is on its way', () => {
    // Bea's tab signs out and Cam signs in; or Bea picks the kids profile there: this tab refreshes once more.
    const cam = makeMe({
      user: { ...bea.user, id: '11111111-1111-4111-8111-333333333333', email: 'cam@example.test', displayName: 'Cam' },
      profile: null,
    });
    const camToken = makeJwt({ sub: cam.user.id, pid: null, jti: 'cam' });
    const beaKids = { ...bea, profile: kidsProfile() };
    const beaKidsToken = makeJwt({ sub: IDS.otherUser, pid: IDS.kids, jti: 'bea-kids' });
    const newer = [
      ['another account', camToken, cam, makeTokens({ accessToken: camToken, refreshToken: undefined, user: cam.user, profileId: null })],
      ['another profile of the same account', beaKidsToken, beaKids, makeTokens({ accessToken: beaKidsToken, refreshToken: undefined, user: bea.user, profileId: IDS.kids })],
    ] as const;
    const firstAnswers = [
      ['answered', () => bea],
      ['refused (503)', () => apiError(503, 'service_unavailable')],
    ] as const;

    for (const [label, newerToken, newerMe, newerRefresh] of newer) {
      for (const [outcome, firstAnswer] of firstAnswers) {
        it(`${label}; the first one ${outcome}: its answer is never shown`, async () => {
          const { server, api, session } = await robinTab();
          const answers = { [beaToken]: deferred<void>(), [newerToken]: deferred<void>() };
          server.on('GET', '/auth/me', async (req) => {
            const token = req.headers.authorization!.replace('Bearer ', '');
            await answers[token]!.promise;
            return token === newerToken ? newerMe : firstAnswer();
          });
          const shown: string[] = [];
          const unsubscribe = session.subscribe(() => {
            const state = session.getSnapshot();
            if (state.status === 'signedIn') shown.push(`${state.me.user.id}/${state.me.profile?.id ?? 'none'}`);
          });
          await act(() => api.http.refresh());
          server.on('POST', '/auth/refresh', newerRefresh);
          await act(() => api.http.refresh());
          await waitFor(() => expect(meCallsWith(server, newerToken)).toHaveLength(1));

          answers[beaToken]!.resolve();
          await ticks();
          expect(shown).not.toContain(`${IDS.otherUser}/none`);
          answers[newerToken]!.resolve();
          await ticks();
          unsubscribe();
          if (label === 'another account' || outcome === 'answered') {
            // The newer tokens' own /auth/me is shown.
            expect(session.getSnapshot()).toEqual({ status: 'signedIn', me: newerMe });
          } else {
            // No answer for this account's tokens: never the previous account's screens.
            expect(session.getSnapshot().status).toBe('error');
          }
          expect(shown).not.toContain(`${IDS.otherUser}/none`);
        });
      }
    }
  });

  it('ends in `error` when the server keeps refusing the tokens its refreshes bring (no endless refreshes)', async () => {
    const { server, api, session } = await robinTab();
    let issued = 0;
    server.on('POST', '/auth/refresh', () =>
      // (After 20, the test's server gives up, so that an endless chain fails this test instead of hanging it.)
      ++issued > 20
        ? apiError(401, 'unauthorized')
        : makeTokens({
            accessToken: makeJwt({ sub: IDS.otherUser, pid: null, jti: `bea-${issued}` }),
            refreshToken: undefined,
            user: bea.user,
            profileId: null,
          }),
    );
    // e.g. replicas behind a load balancer signing with different secrets
    server.on('GET', '/auth/me', apiError(401, 'unauthorized'));
    await act(() => api.http.refresh());
    await waitFor(() => expect(session.getSnapshot().status).toBe('error'));
    await ticks();
    const refreshes = server.callsTo('POST', '/auth/refresh').length;
    await ticks();
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(refreshes);
    expect(refreshes).toBeLessThanOrEqual(5);
  });

  describe('while a profile selection is in flight (Robin’s tab is on “Who’s watching?”)', () => {
    /** `/auth/me` answers Bea for Bea's token, once `beaAnswer` resolves; Robin (no profile) for any other. */
    function meByToken(server: FakeServer, beaAnswer?: Promise<void>) {
      server.on('GET', '/auth/me', async (req) => {
        if (req.headers.authorization !== `Bearer ${beaToken}`) return makeMe({ profile: null });
        await beaAnswer;
        return bea;
      });
    }

    it('follows Bea when the selection’s own 401 refreshes into Bea’s session and the selection fails', async () => {
      // Robin's session was signed out in another tab, which then signed in as Bea (the broadcast never reached this
      // tab): Robin's token is refused, and the cookie refreshes into Bea's session.
      const { server, api, session } = await robinTab(makeMe({ profile: null }));
      meByToken(server);
      server.on('POST', '/auth/profile', (req) =>
        req.headers.authorization === `Bearer ${robinToken}` ? apiError(401, 'unauthorized') : apiError(404, 'not_found'),
      );
      const picked = await act(() => session.selectProfile(IDS.adult).catch((err: unknown) => err));
      expect(picked).toMatchObject({ status: 401 });
      expect((await api.http.tokens.get()).accessToken).toBe(beaToken);
      // Never Robin's screens with Bea's token; the selection is not sent again as Bea.
      await waitFor(() => expect(session.getSnapshot()).toEqual({ status: 'signedIn', me: bea }));
      expect(server.callsTo('POST', '/auth/profile')).toHaveLength(1);
    });

    const failedPicks: Array<[string, unknown, unknown]> = [
      ['a wrong PIN', apiError(403, 'invalid_pin'), { ok: false, reason: 'invalid_pin' }],
      // A real server: Bea's session does not know Robin's profile.
      ['a profile Bea’s session does not have (404)', apiError(404, 'not_found'), { code: 'not_found' }],
    ];
    for (const [label, refusal, outcome] of failedPicks) {
      it(`a selection that fails (${label}) while Bea’s /auth/me is on its way does not stop following Bea`, async () => {
        const { server, api, session } = await robinTab(makeMe({ profile: null }));
        const answer = deferred<void>();
        meByToken(server, answer.promise);
        server.on('POST', '/auth/profile', refusal);
        await act(() => api.http.refresh());
        await waitFor(() => expect(meCallsWith(server, beaToken)).toHaveLength(1));
        const picked = await act(() => session.selectProfile(IDS.adult, { pin: '0000' }).catch((err: unknown) => err));
        expect(picked).toMatchObject(outcome as object);
        answer.resolve();
        await waitFor(() => expect(session.getSnapshot()).toEqual({ status: 'signedIn', me: bea }));
      });
    }

    it('goes back to “Who’s watching?” when the refresh during a failed selection brings another profile', async () => {
      // Robin's adult profile is shown; another tab picked the kids profile; this tab's token expires during a
      // selection (wrong PIN), and its refresh brings the kids profile's token.
      const kidsToken = makeJwt({ pid: IDS.kids, jti: 'robin-kids' });
      const { server, api, session } = await robinTab();
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: kidsToken, refreshToken: undefined, profileId: IDS.kids }));
      server.on('POST', '/auth/profile', (req) =>
        req.headers.authorization === `Bearer ${robinToken}` ? apiError(401, 'unauthorized') : apiError(403, 'invalid_pin'),
      );
      await expect(act(() => session.selectProfile(IDS.adult, { pin: '0000' }))).resolves.toEqual({ ok: false, reason: 'invalid_pin' });
      expect((await api.http.tokens.get()).accessToken).toBe(kidsToken);
      // Never the adult profile's screens on the kids profile's token.
      await waitFor(() => expect(deriveSession(session.getSnapshot())).toMatchObject({ status: 'signedIn', needsProfile: true }));
    });
  });

  it('stays on the other account when its own /auth/me fails after a later re-read loaded it', async () => {
    const { server, api, session } = await robinTab();
    const answer = deferred<void>();
    server.once('GET', '/auth/me', async () => {
      await answer.promise;
      return apiError(503, 'service_unavailable');
    });
    server.on('GET', '/auth/me', bea);
    await act(() => api.http.refresh());
    await waitFor(() => expect(meCallsWith(server, beaToken)).toHaveLength(1));
    await act(() => session.refreshMe());
    expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser);
    answer.resolve();
    await ticks();
    expect(session.getSnapshot()).toMatchObject({ status: 'signedIn', me: { user: { id: IDS.otherUser } } });
  });
});

describe('a request refused for a profile the session no longer has (403 restricted_profile)', () => {
  // The server refuses, failing closed, an access token naming a profile deleted or PIN-locked on another device
  // since; the session itself then has no profile selected. A refreshed token carries that.
  const stale = makeJwt({ pid: IDS.adult, jti: 'before' });
  const fresh = makeJwt({ pid: null, jti: 'after' });
  const refused = () =>
    apiError(403, 'forbidden', RESTRICTED_PROFILE_DETAILS, 'Editing other profiles is not available on a restricted profile.');
  const kidsEdit = (req: { body: unknown }): Profile => ({ ...kidsProfile(), ...(req.body as Partial<Profile>) });

  /** Signed in on the adult profile with the `stale` token; `PATCH /profiles/:id` accepts only `fresh`. */
  async function adultSession(options: { me?: ReturnType<typeof makeMe> } = {}) {
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ accessToken: stale, refreshToken: undefined }))
      .on('GET', '/auth/me', options.me ?? makeMe())
      .on('GET', '/profiles', [makeProfile(), kidsProfile()])
      .on('PATCH', '/profiles/:id', (req) =>
        req.headers.authorization === `Bearer ${fresh}` ? kidsEdit(req) : refused(),
      );
    const ctx = setup({ server });
    const view = renderHook(() => ({ session: useSession(), update: useUpdateProfile(), profiles: useProfiles() }), {
      wrapper: ctx.wrapper,
    });
    await waitFor(() => expect(ctx.session.getSnapshot().status).toBe('signedIn'));
    return { ...ctx, view };
  }

  /** What the server answers once the adult profile was deleted on another device. */
  function profileDeletedElsewhere(server: FakeServer) {
    server.on('POST', '/auth/refresh', makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null }));
    server.on('GET', '/auth/me', makeMe({ profile: null }));
    server.on('GET', '/profiles', [kidsProfile()]);
  }

  it('replaces the token, re-reads the session and sends the request once more', async () => {
    const { server, view, api } = await adultSession();
    await waitFor(() => expect(view.result.current.profiles.isSuccess).toBe(true));
    profileDeletedElsewhere(server);
    const meCalls = server.callsTo('GET', '/auth/me').length;

    const saved = await act(() => view.result.current.update.mutateAsync({ id: IDS.kids, input: { name: 'Pippa' } }));
    expect(saved).toMatchObject({ id: IDS.kids, name: 'Pippa' });
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`).map((c) => c.headers.authorization)).toEqual([
      `Bearer ${stale}`,
      `Bearer ${fresh}`,
    ]);
    // bootstrap + the one replacing the refused token
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2);
    expect(server.callsTo('GET', '/auth/me')).toHaveLength(meCalls + 1);
    expect((await api.http.tokens.get()).accessToken).toBe(fresh);
    // The session follows the server: no profile selected ("Who's watching?"), nothing restricted; the profile list
    // (which still shows the deleted profile) is reloaded.
    expect(view.result.current.session).toMatchObject({ needsProfile: true, isRestrictedProfile: false });
    await waitFor(() => expect(view.result.current.profiles.data?.map((p) => p.id)).toEqual([IDS.kids]));
  });

  it('requests refused with the same token share one refresh and one /auth/me', async () => {
    const { server, api } = await adultSession();
    profileDeletedElsewhere(server);
    const meCalls = server.callsTo('GET', '/auth/me').length;
    const results = await Promise.all([
      api.profiles.update(IDS.kids, { name: 'One' }),
      api.profiles.update(IDS.kids, { name: 'Two' }),
      api.profiles.update(IDS.kids, { name: 'Three' }),
    ]);
    expect(results.map((p) => p.name)).toEqual(['One', 'Two', 'Three']);
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2);
    expect(server.callsTo('GET', '/auth/me')).toHaveLength(meCalls + 1);
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(6);
  });

  it('keeps the refusal when the re-read session shows a restricted profile (made a kids profile elsewhere)', async () => {
    const { server, view, api } = await adultSession();
    const nowKids = makeProfile({ isKids: true, maturityLevel: 7 });
    server.on('POST', '/auth/refresh', makeTokens({ accessToken: makeJwt({ pid: IDS.adult, jti: 'kids' }), refreshToken: undefined }));
    server.on('GET', '/auth/me', makeMe({ profile: nowKids }));
    server.on('PATCH', '/profiles/:id', refused);

    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
      status: 403,
      details: RESTRICTED_PROFILE_DETAILS,
    });
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
    await waitFor(() => expect(view.result.current.session.isRestrictedProfile).toBe(true));
  });

  it('does not ask again from a session that shows a restricted profile (the refusal is expected)', async () => {
    const { server, api } = await adultSession({ me: makeMe({ profile: kidsProfile() }) });
    profileDeletedElsewhere(server);
    await expect(api.profiles.update(IDS.adult, { name: 'Mine now' })).rejects.toMatchObject({ status: 403 });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
    expect(server.callsTo('PATCH', `/profiles/${IDS.adult}`)).toHaveLength(1);
  });

  it('retries at most once when the server still refuses after the re-read', async () => {
    const { server, api, session } = await adultSession();
    server.on('POST', '/auth/refresh', makeTokens({ accessToken: makeJwt({ pid: IDS.adult, jti: 'again' }), refreshToken: undefined }));
    server.on('PATCH', '/profiles/:id', refused);
    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({ details: RESTRICTED_PROFILE_DETAILS });
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(2);
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2);
    expect(session.getSnapshot().status).toBe('signedIn');
  });

  it('does not refresh for a refusal while the session is loading or could not be loaded (nothing to compare with)', async () => {
    for (const status of ['loading', 'error'] as const) {
      const meAnswer = deferred<void>();
      const server = new FakeServer()
        .once('POST', '/auth/refresh', makeTokens({ accessToken: stale, refreshToken: undefined }))
        .on('POST', '/auth/refresh', makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null }))
        .on('GET', '/auth/me', async () => {
          await meAnswer.promise;
          return apiError(503, 'service_unavailable');
        })
        .on('PATCH', '/profiles/:id', (req) => (req.headers.authorization === `Bearer ${fresh}` ? kidsEdit(req) : refused()));
      const { api, session } = setup({ server, bootstrap: false });
      const booting = session.bootstrap();
      await waitFor(() => expect(server.callsTo('GET', '/auth/me')).toHaveLength(1));
      if (status === 'error') {
        meAnswer.resolve();
        await booting;
      }
      expect(session.getSnapshot().status, status).toBe(status);

      await expect(api.profiles.update(IDS.kids, { name: 'Pippa' }), status).rejects.toMatchObject({
        status: 403,
        details: RESTRICTED_PROFILE_DETAILS,
      });
      expect(server.callsTo('POST', '/auth/refresh'), status).toHaveLength(1); // the bootstrap's
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`), status).toHaveLength(1);
      meAnswer.resolve();
      await booting;
    }
  });

  it('leaves other 403s alone', async () => {
    const { server, api } = await adultSession();
    server.on('PATCH', '/profiles/:id', apiError(403, 'forbidden', undefined, 'Admin access required'));
    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({ status: 403 });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
  });

  it('is not asked for a request sent with a token whose account cannot be read: no refresh, the refusal stands', async () => {
    // The api-client sends a request again only as the account its token names; it does not ask without one.
    const server = new FakeServer()
      .once('POST', '/auth/refresh', makeTokens({ accessToken: 'opaque-token', refreshToken: undefined }))
      .on('POST', '/auth/refresh', makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null }))
      .on('GET', '/auth/me', makeMe())
      .on('PATCH', '/profiles/:id', (req) => (req.headers.authorization === `Bearer ${fresh}` ? kidsEdit(req) : refused()));
    const { api, session, wrapper } = setup({ server });
    renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(session.getSnapshot().status).toBe('signedIn'));
    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
      status: 403,
      details: RESTRICTED_PROFILE_DETAILS,
    });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1); // the bootstrap's
    expect(server.callsTo('GET', '/auth/me')).toHaveLength(1);
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
  });

  it('signs out when the session itself ended meanwhile (the refresh is rejected)', async () => {
    const { server, api, session } = await adultSession();
    server.on('POST', '/auth/refresh', apiError(401, 'unauthorized'));
    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({ status: 403 });
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
    await waitFor(() => expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'expired' }));
  });

  it('tries again on the next refusal when the refresh failed without ending the session', async () => {
    const { server, api, session } = await adultSession();
    // Offline, then a proxy answering 503 while the server restarts: the refresh fails, the tokens stay.
    server.once('POST', '/auth/refresh', networkFailure);
    server.once('POST', '/auth/refresh', apiError(503, 'service_unavailable'));
    profileDeletedElsewhere(server);
    for (const name of ['Offline', 'Restarting']) {
      await expect(api.profiles.update(IDS.kids, { name })).rejects.toMatchObject({ details: RESTRICTED_PROFILE_DETAILS });
    }
    expect(session.getSnapshot().status).toBe('signedIn');
    expect((await api.http.tokens.get()).accessToken).toBe(stale);

    // The server is back: the same, still stored token is refused once more and this time replaced.
    await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).resolves.toMatchObject({ name: 'Pippa' });
    expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(4);
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`).map((c) => c.headers.authorization)).toEqual(
      [stale, stale, stale, fresh].map((token) => `Bearer ${token}`),
    );
    expect(deriveSession(session.getSnapshot())).toMatchObject({ needsProfile: true, isRestrictedProfile: false });
  });

  it('a refresh answered after a profile switch made meanwhile does not undo the switch', async () => {
    const { server, api, session } = await adultSession();
    const sam = makeProfile({ id: '33333333-3333-4333-8333-333333333333', name: 'Sam' });
    const samToken = makeJwt({ pid: sam.id, jti: 'sam' });
    // The server handles the refresh while the session has no profile, but its answer arrives after the switch.
    const late = deferred<void>();
    server.on('POST', '/auth/refresh', async () => {
      await late.promise;
      return makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null });
    });
    server.on('POST', '/auth/profile', makeTokens({ accessToken: samToken, refreshToken: undefined, profileId: sam.id }));
    server.on('GET', '/auth/me', (req) =>
      makeMe({ profile: req.headers.authorization === `Bearer ${samToken}` ? sam : null }),
    );
    const meCalls = server.callsTo('GET', '/auth/me').length;

    const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
    await waitFor(() => expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2));
    const selected = await act(() => session.selectProfile(sam.id));
    expect(selected.ok).toBe(true);
    late.resolve();

    // The refusal belongs to the earlier selection: it stands, with no re-read and no second send on Sam's token.
    await expect(edit).resolves.toMatchObject({ status: 403, details: RESTRICTED_PROFILE_DETAILS });
    expect((await api.http.tokens.get()).accessToken).toBe(samToken);
    expect(deriveSession(session.getSnapshot())).toMatchObject({ profileId: sam.id, needsProfile: false });
    expect(server.callsTo('GET', '/auth/me')).toHaveLength(meCalls + 1); // the switch's own
    expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
  });

  describe('the request never runs as another account or profile than it was sent for', () => {
    const bea = makeMe({
      user: { ...makeMe().user, id: IDS.otherUser, email: 'bea@example.test', displayName: 'Bea' },
      profile: null,
    });
    const beaToken = makeJwt({ sub: IDS.otherUser, pid: null, jti: 'bea' });

    /** `PATCH /profiles/:id` sent with `stale` is refused once `answer` resolves; with any other token it is saved. */
    function slowRefusal(server: FakeServer) {
      const answer = deferred<void>();
      server.on('PATCH', '/profiles/:id', async (req) => {
        if (req.headers.authorization !== `Bearer ${stale}`) return kidsEdit(req);
        await answer.promise;
        return refused();
      });
      return answer;
    }

    it('a refusal answered after signing out and into another account stands', async () => {
      const { server, api, session } = await adultSession();
      const answer = slowRefusal(server);
      server.on('POST', '/auth/logout', { ok: true });
      server.on('POST', '/auth/login', makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${beaToken}` ? bea : makeMe()));

      // Robin's edit is answered late; meanwhile Robin signs out and Bea signs in on this device.
      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      await act(() => session.signOut());
      await act(() => session.signIn({ email: 'bea@example.test', password: 'correct horse' }));
      const meCalls = server.callsTo('GET', '/auth/me').length;
      answer.resolve();

      // Robin's refusal stands: nothing is sent with Bea's token, and Bea's session is neither refreshed nor re-read.
      await expect(edit).resolves.toMatchObject({ status: 403, details: RESTRICTED_PROFILE_DETAILS });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1); // the bootstrap's
      expect(server.callsTo('GET', '/auth/me')).toHaveLength(meCalls);
      expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser);
    });

    it('a refusal answered after another profile was picked stands', async () => {
      const { server, api, session } = await adultSession();
      const sam = makeProfile({ id: '33333333-3333-4333-8333-333333333333', name: 'Sam' });
      const samToken = makeJwt({ pid: sam.id, jti: 'sam' });
      const answer = slowRefusal(server);
      server.on('POST', '/auth/profile', makeTokens({ accessToken: samToken, refreshToken: undefined, profileId: sam.id }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${samToken}` ? makeMe({ profile: sam }) : makeMe()));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      const selected = await act(() => session.selectProfile(sam.id));
      expect(selected.ok).toBe(true);
      const meCalls = server.callsTo('GET', '/auth/me').length;
      answer.resolve();

      await expect(edit).resolves.toMatchObject({ status: 403, details: RESTRICTED_PROFILE_DETAILS });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(server.callsTo('GET', '/auth/me')).toHaveLength(meCalls);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ profileId: sam.id });
    });

    it('a profile selection that failed while the refresh was in flight (wrong PIN) changes nothing: the request is sent again', async () => {
      const { server, api, session } = await adultSession();
      const late = deferred<void>();
      server.on('POST', '/auth/refresh', async () => {
        await late.promise;
        return makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null });
      });
      server.on('GET', '/auth/me', makeMe({ profile: null }));
      server.on('POST', '/auth/profile', apiError(403, 'invalid_pin'));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' });
      await waitFor(() => expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(2));
      const picked = await act(() => session.selectProfile(IDS.kids, { pin: '0000' }));
      expect(picked).toMatchObject({ ok: false, reason: 'invalid_pin' });
      late.resolve();

      await expect(edit).resolves.toMatchObject({ id: IDS.kids, name: 'Pippa' });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`).map((c) => c.headers.authorization)).toEqual([
        `Bearer ${stale}`,
        `Bearer ${fresh}`,
      ]);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ needsProfile: true, isRestrictedProfile: false });
    });

    it('keeps the refusal when the refresh brings another account (another tab of this browser signed in as someone else)', async () => {
      const { server, api, session } = await adultSession();
      // Cookie mode: the tabs of a browser share one refresh cookie, so this tab's refresh can bring Bea's session.
      slowRefusal(server).resolve();
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${beaToken}` ? bea : makeMe()));

      await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
        status: 403,
        details: RESTRICTED_PROFILE_DETAILS,
      });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      // The session follows the server, as after any refresh that brings another account.
      await waitFor(() => expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser));
    });

    for (const [label, meFailure] of [
      ['answered 503', () => apiError(503, 'service_unavailable')],
      ['offline', networkFailure],
    ] as const) {
      it(`keeps the refusal when the refresh brings another account and /auth/me cannot be read (${label})`, async () => {
        const { server, api, session } = await adultSession();
        slowRefusal(server).resolve();
        server.on('POST', '/auth/refresh', makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null }));
        server.on('GET', '/auth/me', meFailure);

        // Decided from the tokens alone: the request is not sent again as Bea although nothing could be re-read.
        await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
          status: 403,
          details: RESTRICTED_PROFILE_DETAILS,
        });
        expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`).map((c) => c.headers.authorization)).toEqual([
          `Bearer ${stale}`,
        ]);
        // Nor does the session keep showing Robin while holding Bea's token: it cannot load Bea, so it reports the
        // server unreachable, and its retry loads the account of the stored tokens.
        await waitFor(() => expect(session.getSnapshot().status).toBe('error'));
        server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${beaToken}` ? bea : makeMe()));
        await act(() => session.bootstrap());
        expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser);
      });
    }

    it('keeps the refusal when the refresh brings another account and only the recovery’s re-read would fail', async () => {
      const { server, api, session } = await adultSession();
      slowRefusal(server).resolve();
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null }));
      // The first /auth/me after the refresh (loading Bea) succeeds; any later one fails.
      server.once('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${beaToken}` ? bea : makeMe()));
      server.on('GET', '/auth/me', apiError(503, 'service_unavailable'));

      await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({ status: 403 });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      // The answer that loaded Bea is not thrown away by a re-read of the recovery: the session shows Bea.
      await waitFor(() => expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser));
    });

    it('keeps the refusal when the re-read fails, though the refreshed token is the same account’s', async () => {
      // Whether the session now shows a restricted profile cannot be told: the request is not sent again.
      const { server, api, session } = await adultSession();
      profileDeletedElsewhere(server);
      server.on('GET', '/auth/me', apiError(503, 'service_unavailable'));
      await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
        status: 403,
        details: RESTRICTED_PROFILE_DETAILS,
      });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect((await api.http.tokens.get()).accessToken).toBe(fresh);
      expect(session.getSnapshot().status).toBe('signedIn');
    });

    it('cookie mode: a profile of the same account picked in another tab is followed, and the request sent as it', async () => {
      // Same account, so the server checks the request again for Sam: nothing can be gained, and nothing is lost.
      const { server, api, session } = await adultSession();
      const sam = makeProfile({ id: '33333333-3333-4333-8333-333333333333', name: 'Sam' });
      const samToken = makeJwt({ pid: sam.id, jti: 'sam' });
      slowRefusal(server).resolve();
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: samToken, refreshToken: undefined, profileId: sam.id }));
      server.on('GET', '/auth/me', (req) => makeMe({ profile: req.headers.authorization === `Bearer ${samToken}` ? sam : null }));

      await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).resolves.toMatchObject({ name: 'Pippa' });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`).map((c) => c.headers.authorization)).toEqual([
        `Bearer ${stale}`,
        `Bearer ${samToken}`,
      ]);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ profileId: sam.id, user: { id: IDS.user } });
    });

    /** `PATCH /profiles/:id` sent with `stale` is answered 401 once `answer` resolves; with any other token it is saved. */
    function slowExpiry(server: FakeServer) {
      const answer = deferred<void>();
      server.on('PATCH', '/profiles/:id', async (req) => {
        if (req.headers.authorization !== `Bearer ${stale}`) return kidsEdit(req);
        await answer.promise;
        return apiError(401, 'unauthorized');
      });
      return answer;
    }

    it('a 401 answered after signing out and into another account is neither refreshed nor sent again as that account', async () => {
      const { server, api, session } = await adultSession();
      const answer = slowExpiry(server);
      server.on('POST', '/auth/logout', { ok: true });
      server.on('POST', '/auth/login', makeTokens({ accessToken: beaToken, refreshToken: undefined, user: bea.user, profileId: null }));
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: makeJwt({ sub: IDS.otherUser, pid: null, jti: 'bea2' }), refreshToken: undefined }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${beaToken}` ? bea : makeMe()));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      await act(() => session.signOut());
      await act(() => session.signIn({ email: 'bea@example.test', password: 'correct horse' }));
      answer.resolve();

      await expect(edit).resolves.toMatchObject({ status: 401 });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1); // the bootstrap's
      expect(deriveSession(session.getSnapshot()).user?.id).toBe(IDS.otherUser);
      expect((await api.http.tokens.get()).accessToken).toBe(beaToken);
    });

    it('a 401 answered after another profile was picked is neither refreshed nor sent again as that profile', async () => {
      const { server, api, session } = await adultSession();
      const sam = makeProfile({ id: '33333333-3333-4333-8333-333333333333', name: 'Sam' });
      const samToken = makeJwt({ pid: sam.id, jti: 'sam' });
      const answer = slowExpiry(server);
      server.on('POST', '/auth/profile', makeTokens({ accessToken: samToken, refreshToken: undefined, profileId: sam.id }));
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: makeJwt({ pid: sam.id, jti: 'sam2' }), refreshToken: undefined }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${samToken}` ? makeMe({ profile: sam }) : makeMe()));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      expect((await act(() => session.selectProfile(sam.id))).ok).toBe(true);
      answer.resolve();

      await expect(edit).resolves.toMatchObject({ status: 401 });
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(deriveSession(session.getSnapshot())).toMatchObject({ status: 'signedIn', profileId: sam.id });
    });

    it('a 401 answered while a profile switch made since is still on its way stands too (the server switched already)', async () => {
      const { server, api, session } = await adultSession();
      const sam = makeProfile({ id: '33333333-3333-4333-8333-333333333333', name: 'Sam' });
      const samToken = makeJwt({ pid: sam.id, jti: 'sam' });
      const answer = slowExpiry(server);
      const switched = deferred<void>();
      let selected: string = IDS.adult;
      server.on('POST', '/auth/profile', async () => {
        selected = sam.id; // handled at once; the answer is still on its way
        await switched.promise;
        return makeTokens({ accessToken: samToken, refreshToken: undefined, profileId: sam.id });
      });
      server.on('POST', '/auth/refresh', () => makeTokens({ accessToken: makeJwt({ pid: selected, jti: 'refreshed' }), refreshToken: undefined }));
      server.on('GET', '/auth/me', (req) => (req.headers.authorization === `Bearer ${samToken}` ? makeMe({ profile: sam }) : makeMe()));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      const selecting = session.selectProfile(sam.id);
      await waitFor(() => expect(server.callsTo('POST', '/auth/profile')).toHaveLength(1));
      answer.resolve();

      // Not refreshed into Sam's profile, not sent again as Sam: the adult profile's 401 stands.
      await expect(edit).resolves.toMatchObject({ status: 401 });
      switched.resolve();
      expect((await act(() => selecting)).ok).toBe(true);
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1); // the bootstrap's
      expect(deriveSession(session.getSnapshot())).toMatchObject({ status: 'signedIn', profileId: sam.id });
    });

    it('a 401 answered while the sign-out is still on its way is neither refreshed nor sent again', async () => {
      const { server, api, session } = await adultSession();
      const answer = slowExpiry(server);
      const revoked = deferred<void>();
      server.on('POST', '/auth/logout', async () => {
        await revoked.promise; // e.g. a stalled connection: the screen shows the sign-in already
        return { ok: true };
      });
      server.on('POST', '/auth/refresh', makeTokens({ accessToken: fresh, refreshToken: undefined, profileId: null }));

      const edit = api.profiles.update(IDS.kids, { name: 'Pippa' }).catch((err: unknown) => err);
      await waitFor(() => expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1));
      const signingOut = session.signOut();
      await waitFor(() => expect(server.callsTo('POST', '/auth/logout')).toHaveLength(1));
      answer.resolve();

      await expect(edit).resolves.toMatchObject({ status: 401 });
      revoked.resolve();
      await act(() => signingOut);
      expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1); // the bootstrap's
      expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' });
      expect(await api.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });
    });
  });

  describe('a refresh that fails during the recovery', () => {
    const transient: Array<[string, () => unknown]> = [
      ['offline', networkFailure],
      ['400', () => apiError(400, 'validation_error')],
      ['404 (a proxy while the server restarts)', () => apiError(404, 'not_found')],
      ['408', () => apiError(408, 'http_error')],
      ['409', () => apiError(409, 'conflict')],
      ['413', () => apiError(413, 'http_error')],
      ['422', () => apiError(422, 'http_error')],
      ['429', () => apiError(429, 'rate_limited')],
      ['500', () => apiError(500, 'internal_error')],
      ['502', () => apiError(502, 'http_error')],
      ['503', () => apiError(503, 'service_unavailable')],
      ['504', () => apiError(504, 'http_error')],
    ];
    for (const [label, failure] of transient) {
      it(`answered ${label}: keeps the session and its tokens; the request fails with its own error`, async () => {
        const { server, api, session } = await adultSession();
        server.on('POST', '/auth/refresh', failure);
        await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({
          status: 403,
          details: RESTRICTED_PROFILE_DETAILS,
        });
        await act(() => session.handleSessionExpired());
        expect(session.getSnapshot().status).toBe('signedIn');
        expect((await api.http.tokens.get()).accessToken).toBe(stale);
        expect(server.callsTo('PATCH', `/profiles/${IDS.kids}`)).toHaveLength(1);
      });
    }

    for (const [label, failure] of [
      ['401', () => apiError(401, 'unauthorized')],
      ['403 account_disabled', () => apiError(403, 'account_disabled')],
    ] as const) {
      it(`answered ${label} (rejected): signs out`, async () => {
        const { server, api, session } = await adultSession();
        server.on('POST', '/auth/refresh', failure);
        await expect(api.profiles.update(IDS.kids, { name: 'Pippa' })).rejects.toMatchObject({ status: 403 });
        await waitFor(() => expect(session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'expired' }));
        expect(await api.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });
      });
    }
  });
});

describe('derived helpers', () => {
  it('derives entitlement, staff and kids flags', () => {
    const inactive = makeMe({ entitlements: { ...makeMe().entitlements, active: false } });
    expect(deriveSession({ status: 'signedIn', me: inactive }).isEntitled).toBe(false);

    const admin = makeMe({
      user: { ...makeMe().user, role: 'admin' },
      entitlements: { ...inactive.entitlements, isStaff: true },
    });
    expect(deriveSession({ status: 'signedIn', me: admin })).toMatchObject({
      isStaff: true,
      isEntitled: true,
      isOwner: false,
    });

    const owner = makeMe({ user: { ...makeMe().user, role: 'owner' } });
    expect(deriveSession({ status: 'signedIn', me: owner })).toMatchObject({ isStaff: true, isOwner: true });

    expect(deriveSession({ status: 'signedIn', me: makeMe({ profile: kidsProfile() }) }).isKidsProfile).toBe(
      true,
    );
    // Restricted = kids, or any profile below 18+ (a teen's 13+); an account-level session is not.
    expect(
      deriveSession({ status: 'signedIn', me: makeMe({ profile: kidsProfile() }) }).isRestrictedProfile,
    ).toBe(true);
    const teen = { ...kidsProfile(), isKids: false, maturityLevel: 13 as const };
    expect(deriveSession({ status: 'signedIn', me: makeMe({ profile: teen }) })).toMatchObject({
      isKidsProfile: false,
      isRestrictedProfile: true,
    });
    const grownUp = { ...kidsProfile(), isKids: false, maturityLevel: 18 as const };
    expect(deriveSession({ status: 'signedIn', me: makeMe({ profile: grownUp }) }).isRestrictedProfile).toBe(
      false,
    );
    expect(deriveSession({ status: 'signedIn', me: makeMe({ profile: null }) }).isRestrictedProfile).toBe(
      false,
    );
    expect(deriveSession({ status: 'signedOut', reason: 'initial' })).toMatchObject({
      isSignedIn: false,
      needsProfile: false,
      isEntitled: false,
      isStaff: false,
      me: null,
    });
  });

  it('is referentially stable per state', () => {
    const state = { status: 'signedIn', me: makeMe() } as const;
    expect(deriveSession(state)).toBe(deriveSession(state));
  });
});

describe('refreshMe & patchMe', () => {
  it('reloads me, latest response wins', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .once('GET', '/auth/me', makeMe());
    const { session } = setup({ server, bootstrap: false });
    await session.bootstrap();
    server.once('GET', '/auth/me', () => first.promise).once('GET', '/auth/me', () => second.promise);

    const a = session.refreshMe();
    const b = session.refreshMe();
    second.resolve(makeMe({ user: { ...makeMe().user, displayName: 'Newest' } }));
    await b;
    first.resolve(makeMe({ user: { ...makeMe().user, displayName: 'Stale' } }));
    await a;
    expect(deriveSession(session.getSnapshot()).user?.displayName).toBe('Newest');
  });

  it('resolves null instead of rejecting when offline', async () => {
    const { session, server } = setup({ me: makeMe(), bootstrap: false });
    await session.bootstrap();
    server.on('GET', '/auth/me', networkFailure);
    await expect(session.refreshMe()).resolves.toBeNull();
    expect(session.getSnapshot().status).toBe('signedIn');
  });

  it('patches me locally', async () => {
    const { session } = setup({ me: makeMe(), bootstrap: false });
    await session.bootstrap();
    session.patchMe((me) => ({ ...me, user: { ...me.user, displayName: 'Patched' } }));
    expect(deriveSession(session.getSnapshot()).user?.displayName).toBe('Patched');
  });
});

describe('cross-tab', () => {
  it('signing out in one tab signs the other tabs out', async () => {
    const { createWebTokenStorage } = await import('../web');
    // One backend and one cookie jar shared by both tabs: logging out clears the refresh cookie.
    let cookie = true;
    const server = new FakeServer()
      .on('POST', '/auth/refresh', () =>
        cookie ? makeTokens({ refreshToken: undefined }) : apiError(401, 'unauthorized'),
      )
      .on('GET', '/auth/me', makeMe())
      .on('POST', '/auth/logout', () => {
        cookie = false;
        return { ok: true };
      });
    // This browser signed in earlier (the marker lives next to the cookie, shared by the tabs).
    const markers = new Map<string, string>([['vyntrix.web-session', '1']]);
    const markerStorage = {
      getItem: (key: string) => markers.get(key) ?? null,
      setItem: (key: string, value: string) => void markers.set(key, value),
      removeItem: (key: string) => void markers.delete(key),
    };
    const tab = () =>
      setup({
        server,
        storage: createWebTokenStorage({ channelName: 'vc-cross-tab', markerStorage }),
        bootstrap: false,
      });
    const a = tab();
    const b = tab();
    await Promise.all([a.session.bootstrap(), b.session.bootstrap()]);
    expect(b.session.getSnapshot().status).toBe('signedIn');

    await a.session.signOut();
    expect(markers.size).toBe(0);
    await waitFor(() =>
      expect(b.session.getSnapshot()).toEqual({ status: 'signedOut', reason: 'signed_out' }),
    );
    expect(await b.api.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });
    // A late "updated" from before the sign-out makes a tab re-check the cookie, which is gone now.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(a.session.getSnapshot().status).toBe('signedOut');
    expect(b.session.getSnapshot().status).toBe('signedOut');
    a.session.destroy();
    b.session.destroy();
  });
});
