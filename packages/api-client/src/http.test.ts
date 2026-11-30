import { describe, expect, it, vi } from 'vitest';
import { SERVED_IMAGE_WIDTHS } from '@viaucloudy/contracts';
import { AuthApi } from './auth';
import { ApiError, HttpClient, isRefreshRejection, type StoredTokens, type TokenStore } from './http';
import { IMAGE_WIDTHS, imageUrl, snapImageWidth } from './images';
import { PlaybackApi } from './playback';
import { SystemApi } from './system';

/** A client whose fetch answers every request with `status` and `body` (JSON unless a string). */
function clientAnswering(status: number, body: unknown) {
  const fetchImpl = (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' },
    })) as typeof fetch;
  return new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'web', deviceName: 'Test' }, fetch: fetchImpl });
}

const caught = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

/** A JWT-shaped access token of `account` (the client reads `sub` locally and never verifies). */
const jwt = (account: string, id: string) => `h.${btoa(JSON.stringify({ sub: account, jti: id }))}.s`;
const bearer = (token: string) => `Bearer ${token}`;

describe('ApiError', () => {
  it('keeps the parsed error envelope as body next to code/message/details', async () => {
    const envelope = { error: { code: 'stream_limit_reached', message: 'Too many streams', details: { maxStreams: 2 } } };
    const err = await caught(clientAnswering(409, envelope).request('POST', '/playback/start', { auth: false }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'stream_limit_reached', message: 'Too many streams', details: { maxStreams: 2 }, body: envelope });
  });

  it('keeps non-envelope bodies (JSON or text) so callers can read them', async () => {
    const json = await caught(clientAnswering(502, { upstream: 'down' }).request('GET', '/x', { auth: false }));
    expect(json).toMatchObject({ status: 502, code: 'http_error', body: { upstream: 'down' } });
    const text = await caught(clientAnswering(502, 'Bad Gateway').request('GET', '/x', { auth: false }));
    expect(text).toMatchObject({ status: 502, code: 'http_error', message: 'HTTP 502', body: 'Bad Gateway' });
  });

  it('never takes a code or message that is not a string from a foreign error body', async () => {
    // e.g. a proxy or another service in front of the API: `{ "error": "Bad Gateway" }`, `{ "error": { "code": 502 } }`.
    const flat = await caught(clientAnswering(502, { error: 'Bad Gateway' }).request('GET', '/x', { auth: false }));
    expect(flat).toMatchObject({ status: 502, code: 'http_error', message: 'HTTP 502', details: undefined, body: { error: 'Bad Gateway' } });
    const numeric = await caught(clientAnswering(502, { error: { code: 502, message: { text: 'x' } } }).request('GET', '/x', { auth: false }));
    expect(numeric).toMatchObject({ code: 'http_error', message: 'HTTP 502' });
    const nul = await caught(clientAnswering(500, null).request('GET', '/x', { auth: false }));
    expect(nul).toMatchObject({ status: 500, code: 'http_error', body: null });
  });
});

describe('SystemApi.health', () => {
  const degraded = { status: 'degraded', version: '0.1.0', uptimeSeconds: 12, database: 'error' };

  it('resolves with the HealthStatus while the server reports itself degraded (503)', async () => {
    expect(await new SystemApi(clientAnswering(503, degraded)).health()).toEqual(degraded);
    expect(await new SystemApi(clientAnswering(200, { ...degraded, status: 'ok', database: 'ok' })).health()).toMatchObject({ status: 'ok' });
  });

  it('still rejects for a 503 that is not a health report, and for other statuses', async () => {
    expect(await caught(new SystemApi(clientAnswering(503, 'Service Unavailable')).health())).toMatchObject({ status: 503 });
    expect(await caught(new SystemApi(clientAnswering(503, { error: { code: 'internal_error', message: 'x' } })).health())).toBeInstanceOf(ApiError);
    expect(await caught(new SystemApi(clientAnswering(500, degraded)).health())).toMatchObject({ status: 500 });
    // A contradictory 503 "ok" report is not a degraded health status.
    const okOn503 = await caught(new SystemApi(clientAnswering(503, { ...degraded, status: 'ok', database: 'ok' })).health());
    expect(okOn503).toBeInstanceOf(ApiError);
    expect(okOn503).toMatchObject({ status: 503, body: { status: 'ok' } });
  });
});

describe('images', () => {
  it('uses the server-side width list', () => {
    expect(IMAGE_WIDTHS).toBe(SERVED_IMAGE_WIDTHS);
    expect(snapImageWidth(1)).toBe(92);
    expect(snapImageWidth(300)).toBe(342);
    expect(snapImageWidth(342)).toBe(342);
    expect(snapImageWidth(10_000)).toBe(3840);
    expect(imageUrl('https://watch.example.com/', 'tmdb_abc', 400)).toBe('https://watch.example.com/api/v1/images/tmdb_abc?w=500&format=webp');
    expect(imageUrl('', null, 400)).toBeNull();
  });
});

describe('keepalive', () => {
  it('passes keepalive to fetch only when asked (playback stop from pagehide)', async () => {
    const inits: Array<RequestInit | undefined> = [];
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      inits.push(init);
      return new Response(JSON.stringify({ ok: true, nextEpisode: null }), { status: 200 });
    }) as typeof fetch;
    const http = new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'web', deviceName: 'Test' }, fetch: fetchImpl });
    const playback = new PlaybackApi(http);
    await playback.stop('s1', { positionMs: 1000 });
    await playback.stop('s1', { positionMs: 2000 }, { keepalive: true });
    await playback.progress('s1', { positionMs: 3000, state: 'paused' }, { keepalive: true });
    expect(inits[0]).not.toHaveProperty('keepalive');
    expect(inits[1]).toMatchObject({ method: 'POST', keepalive: true, body: JSON.stringify({ positionMs: 2000 }) });
    expect(inits[2]).toMatchObject({ keepalive: true });
  });
});

describe('recover (a refusal the client can fix, e.g. a stale access token)', () => {
  const refusal = { error: { code: 'forbidden', message: 'Refused', details: { reason: 'restricted_profile' } } };
  // Two tokens of Robin's account, e.g. before and after a profile was deleted on another device.
  const old = jwt('robin', 'old');
  const fresh = jwt('robin', 'new');

  /** A client holding access token `old`; `answer(authorization, path)` decides each response. */
  function setup(answer: (authorization: string | undefined, path: string) => [number, unknown]) {
    const seen: Array<{ path: string; authorization: string | undefined }> = [];
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      seen.push({ path, authorization });
      const [status, body] = answer(authorization, path);
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const recovered: Array<{ code: string; accessToken: string }> = [];
    let decision: () => Promise<boolean> = async () => {
      await http.tokens.set({ accessToken: fresh, refreshToken: null });
      return true;
    };
    const http = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'web', deviceName: 'Test' },
      fetch: fetchImpl,
      recover: (error, accessToken) => {
        recovered.push({ code: error.code, accessToken });
        return decision();
      },
    });
    void http.tokens.set({ accessToken: old, refreshToken: null });
    return { http, seen, recovered, decide: (next: () => Promise<boolean>) => (decision = next) };
  }

  it('sends the request once more, with the token stored by then, when recover resolves true', async () => {
    const { http, seen, recovered } = setup((auth) => (auth === bearer(fresh) ? [200, { ok: true }] : [403, refusal]));
    await expect(http.request('PATCH', '/profiles/p1', { body: { name: 'A' } })).resolves.toEqual({ ok: true });
    expect(recovered).toEqual([{ code: 'forbidden', accessToken: old }]);
    expect(seen.map((s) => s.authorization)).toEqual([bearer(old), bearer(fresh)]);
  });

  it('rejects with the error when recover resolves false or throws, and retries at most once', async () => {
    const { http, seen, decide } = setup(() => [403, refusal]);
    decide(async () => false);
    await expect(http.request('GET', '/admin/stats')).rejects.toMatchObject({ status: 403, details: { reason: 'restricted_profile' } });
    expect(seen).toHaveLength(1);
    decide(async () => {
      throw new Error('boom');
    });
    await expect(http.request('GET', '/admin/stats')).rejects.toMatchObject({ status: 403 });
    expect(seen).toHaveLength(2);
    // Refused again after the retry: that error, no second recovery.
    decide(async () => true);
    await expect(http.request('GET', '/admin/stats')).rejects.toMatchObject({ status: 403 });
    expect(seen).toHaveLength(4);
  });

  it('is not asked for successes, 401s (the refresh handles those) or requests without auth', async () => {
    const answers: Record<string, [number, unknown]> = {
      '/ok': [200, { ok: true }],
      '/gone': [401, { error: { code: 'unauthorized' } }],
      '/auth/refresh': [401, { error: { code: 'unauthorized' } }],
    };
    const { http, recovered } = setup((_auth, path) => answers[path] ?? [403, refusal]);
    await http.request('GET', '/ok');
    await expect(http.request('GET', '/gone')).rejects.toMatchObject({ status: 401 });
    await expect(http.request('GET', '/public', { auth: false })).rejects.toMatchObject({ status: 403 });
    expect(recovered).toEqual([]);
  });

  describe('once other tokens were stored or cleared since the request was sent', () => {
    const refreshed = jwt('robin', 'refreshed');
    /**
     * Holds `old` / `r0`; `PATCH /profiles/p1` sent with `old` is refused once `release()` is called, with any other
     * token it is saved; `/auth/refresh` answers `refreshed`. `recover` runs `decide()`.
     */
    function setup(decide: (http: HttpClient) => Promise<boolean>, tokenStore?: TokenStore) {
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let sent!: () => void;
      const firstSent = new Promise<void>((resolve) => (sent = resolve));
      const seen: Array<string | undefined> = [];
      const fetchImpl = (async (input: unknown, init?: RequestInit) => {
        const path = new URL(String(input)).pathname.replace('/api/v1', '');
        const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
        const json = (status: number, body: unknown) =>
          new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
        if (path === '/auth/refresh') return json(200, { accessToken: refreshed, refreshToken: 'r1' });
        seen.push(authorization);
        sent();
        if (authorization !== bearer(old)) return json(200, { ok: true });
        await released;
        return json(403, refusal);
      }) as typeof fetch;
      const asked: Array<string> = [];
      const http: HttpClient = new HttpClient({
        baseUrl: 'https://watch.example.com',
        identity: { platform: 'android', deviceName: 'Test' },
        fetch: fetchImpl,
        tokenStore,
        recover: (_error, accessToken) => {
          asked.push(accessToken);
          return decide(http);
        },
      });
      void http.tokens.set({ accessToken: old, refreshToken: 'r0' });
      const edit = () => http.request('PATCH', '/profiles/p1', { body: { name: 'A' } });
      return { http, seen, asked, release, firstSent, edit };
    }

    it('a refusal answered after a sign-in, profile switch or sign-out stands: not asked, not sent with the new tokens', async () => {
      const changes: Array<(http: HttpClient) => Promise<void>> = [
        (http) => http.storeTokens({ accessToken: jwt('bea', 'login'), refreshToken: 'r-other' }), // sign-in
        (http) => http.storeTokens({ accessToken: jwt('robin', 'sam') }), // profile switch (keeps the refresh token)
        (http) => http.clearTokens(), // sign-out
      ];
      for (const change of changes) {
        const { http, seen, asked, release, firstSent, edit } = setup(async () => true);
        const before = http.tokenGeneration;
        const pending = edit();
        await firstSent;
        await change(http);
        expect(http.tokenGeneration).not.toBe(before);
        release();
        await expect(pending).rejects.toMatchObject({ status: 403, details: { reason: 'restricted_profile' } });
        expect(asked).toEqual([]);
        expect(seen).toEqual([bearer(old)]);
      }
    });

    it('a switch made while recover runs is caught too; a refresh keeps the generation and the request is sent again', async () => {
      const switched = setup(async (http) => {
        await http.storeTokens({ accessToken: jwt('robin', 'sam') });
        return true;
      });
      switched.release();
      await expect(switched.edit()).rejects.toMatchObject({ status: 403 });
      expect(switched.asked).toEqual([old]);
      expect(switched.seen).toEqual([bearer(old)]);

      const refreshed = setup((http) => http.refresh());
      const before = refreshed.http.tokenGeneration;
      refreshed.release();
      await expect(refreshed.edit()).resolves.toEqual({ ok: true });
      expect(refreshed.http.tokenGeneration).toBe(before);
      expect(refreshed.seen).toEqual([bearer(old), bearer(jwt('robin', 'refreshed'))]);
    });

    it('a request that read its token while a sign-in was still being written (slow keychain) is not sent again', async () => {
      let written!: () => void;
      const keychain = new Promise<void>((resolve) => (written = resolve));
      let stored: StoredTokens = { accessToken: null, refreshToken: null };
      const slow: TokenStore = {
        get: () => stored,
        set: async (tokens) => {
          if (tokens.accessToken !== old) await keychain;
          stored = tokens;
        },
        clear: () => {
          stored = { accessToken: null, refreshToken: null };
        },
      };
      const { http, seen, asked, release, firstSent, edit } = setup(async () => true, slow);
      const signIn = http.storeTokens({ accessToken: jwt('bea', 'login'), refreshToken: 'r-other' });
      const pending = edit(); // sent with `old`: the sign-in is not written yet
      await firstSent;
      written();
      await signIn;
      release();
      await expect(pending).rejects.toMatchObject({ status: 403 });
      expect(asked).toEqual([]);
      expect(seen).toEqual([bearer(old)]);
    });
  });
});

describe('a refresh answered after other tokens were stored or cleared', () => {
  /** Token mode, holding `old` / `r0`; each `/auth/refresh` answers `[status, body]` once `release()` is called. */
  function setup(status: number, body: unknown) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const fetchImpl = (async () => {
      await released;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const issued: string[] = [];
    const http = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'android', deviceName: 'Test' },
      fetch: fetchImpl,
      onTokens: (tokens) => issued.push(tokens.accessToken ?? 'none'),
    });
    void http.tokens.set({ accessToken: 'old', refreshToken: 'r0' });
    return { http, release, issued };
  }

  it('keeps the access token of a profile switch made meanwhile, and the rotated refresh token', async () => {
    // The server handled the refresh before the switch (its token names the earlier profile) but answered it last.
    const { http, release, issued } = setup(200, { accessToken: 'refreshed', refreshToken: 'r1' });
    const refreshed = http.refresh();
    await http.storeTokens({ accessToken: 'switched' }); // POST /auth/profile keeps the refresh token
    release();
    await expect(refreshed).resolves.toBe(true);
    // r0 was rotated: keeping it would make the next refresh look like a replayed token.
    expect(await http.tokens.get()).toEqual({ accessToken: 'switched', refreshToken: 'r1' });
    expect(issued).toEqual(['switched']);
  });

  it('never brings back a signed-out session, nor ends a newer sign-in when rejected', async () => {
    const signedOut = setup(200, { accessToken: 'refreshed', refreshToken: 'r1' });
    const late = signedOut.http.refresh();
    await signedOut.http.clearTokens();
    signedOut.release();
    await expect(late).resolves.toBe(false);
    expect(await signedOut.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });

    const signedIn = setup(401, { error: { code: 'unauthorized', message: 'Session expired' } });
    const rejected = signedIn.http.refresh();
    await signedIn.http.storeTokens({ accessToken: 'new-login', refreshToken: 'r-new' });
    signedIn.release();
    await expect(rejected).resolves.toBe(true);
    expect(await signedIn.http.tokens.get()).toEqual({ accessToken: 'new-login', refreshToken: 'r-new' });
    expect(signedOut.issued).toEqual([]);
  });

  /** A `TokenStore` that answers, a tick later, what it held when asked (e.g. AsyncStorage). */
  function slowReadStore(initial: StoredTokens) {
    let stored = initial;
    let during: (() => void) | null = null;
    const store: TokenStore = {
      get: async () => {
        const snapshot = stored;
        const run = during;
        during = null;
        run?.();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return snapshot;
      },
      set: async (tokens) => void (stored = tokens),
      clear: async () => void (stored = { accessToken: null, refreshToken: null }),
    };
    /** `run` is called within the next read. */
    const duringNextRead = (run: () => void) => (during = run);
    return { store, duringNextRead, stored: () => stored };
  }

  const refreshAnswer = () =>
    new Response(JSON.stringify({ accessToken: jwt('robin', 'refreshed'), refreshToken: 'r1' }), { status: 200 });

  it('also when they are stored or cleared while it reads the store to store its answer (async TokenStore)', async () => {
    const cases: Array<[string, (http: HttpClient) => Promise<void>, StoredTokens, boolean]> = [
      ['sign-out', (http) => http.clearTokens(), { accessToken: null, refreshToken: null }, false],
      [
        'sign-in as Bea',
        (http) => http.storeTokens({ accessToken: jwt('bea', 'login'), refreshToken: 'rB' }),
        { accessToken: jwt('bea', 'login'), refreshToken: 'rB' },
        true,
      ],
    ];
    for (const [label, change, expected, result] of cases) {
      const { store, duringNextRead, stored } = slowReadStore({ accessToken: jwt('robin', 'old'), refreshToken: 'r0' });
      let http!: HttpClient;
      const fetchImpl = (async () => {
        duringNextRead(() => void change(http));
        return refreshAnswer();
      }) as typeof fetch;
      http = new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'android', deviceName: 'Test' }, fetch: fetchImpl, tokenStore: store });
      await expect(http.refresh(), label).resolves.toBe(result);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stored(), label).toEqual(expected);
    }
  });

  it('a profile switch that read the store before the answer arrived does not put back the rotated refresh token', async () => {
    // Async TokenStore: the switch's read of the store is the slow one; the refresh's answer arrives meanwhile.
    let stored: StoredTokens = { accessToken: jwt('robin', 'old'), refreshToken: 'r0' };
    let holdNextRead: Promise<void> | null = null;
    const store: TokenStore = {
      get: async () => {
        const snapshot = stored;
        const hold = holdNextRead;
        holdNextRead = null;
        await hold;
        return snapshot;
      },
      set: async (tokens) => void (stored = tokens),
      clear: async () => void (stored = { accessToken: null, refreshToken: null }),
    };
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const fetchImpl = (async () => {
      await answered;
      return refreshAnswer();
    }) as typeof fetch;
    const http = new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'android', deviceName: 'Test' }, fetch: fetchImpl, tokenStore: store });
    const refreshed = http.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0)); // the refresh has read r0 and is on its way
    let releaseRead!: () => void;
    holdNextRead = new Promise<void>((resolve) => (releaseRead = resolve));
    const switched = http.storeTokens({ accessToken: jwt('robin', 'switched') }); // POST /auth/profile keeps r0
    answer();
    await new Promise((resolve) => setTimeout(resolve, 10)); // the answer is in before the switch's read returns
    releaseRead();
    await switched;
    await expect(refreshed).resolves.toBe(true);
    // r0 was rotated: presenting it on the next refresh would look like a replayed token and end the session.
    expect(stored).toEqual({ accessToken: jwt('robin', 'switched'), refreshToken: 'r1' });
  });

  it('a sign-out made while it reads the store to keep its rotated refresh token is not undone either', async () => {
    // Answered after a profile switch, the refresh only keeps its rotated refresh token; the device signs out while
    // it reads the store to do that.
    const { store, duringNextRead, stored } = slowReadStore({ accessToken: jwt('robin', 'old'), refreshToken: 'r0' });
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let http!: HttpClient;
    const fetchImpl = (async () => {
      await answered;
      duringNextRead(() => void http.clearTokens());
      return refreshAnswer();
    }) as typeof fetch;
    http = new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'android', deviceName: 'Test' }, fetch: fetchImpl, tokenStore: store });
    const refreshed = http.refresh();
    await http.storeTokens({ accessToken: jwt('robin', 'switched') });
    answer();
    await expect(refreshed).resolves.toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(stored()).toEqual({ accessToken: null, refreshToken: null });
  });
});

describe('sending a request again: only as the account it was first sent for, and never after this client changed identity', () => {
  const robin = jwt('robin', 'expired');
  const refreshedFor: Record<string, string> = { r0: jwt('robin', 'refreshed'), rB: jwt('bea', 'refreshed') };
  const refusal = { error: { code: 'forbidden', message: 'Refused', details: { reason: 'restricted_profile' } } };

  /**
   * Holds `initial` (default `robin` / `r0`). `PATCH /x` sent with `robin` is answered `first` ([401] by default)
   * once `release()` is called; with any other token (or none) it is answered 200. `/auth/refresh` answers `refresh`
   * (default: a token of the refresh token's account, or Robin's in cookie mode).
   */
  function setup(
    options: {
      initial?: StoredTokens;
      first?: [number, unknown];
      cookie?: boolean;
      refresh?: (refreshToken: string | undefined) => Promise<Response> | Response;
      recover?: (http: HttpClient) => Promise<boolean>;
      released?: boolean;
      tokenStore?: TokenStore;
    } = {},
  ) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    if (options.released) release();
    let sent!: () => void;
    const firstSent = new Promise<void>((resolve) => (sent = resolve));
    const seen: Array<string | undefined> = [];
    const refreshes: Array<string | undefined> = [];
    const asked: Array<string> = [];
    let expired = 0;
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const [firstStatus, firstBody] = options.first ?? [401, { error: { code: 'unauthorized', message: 'Expired' } }];
    const initial = options.initial ?? { accessToken: robin, refreshToken: 'r0' };
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (path === '/auth/refresh') {
        const { refreshToken } = JSON.parse(String(init?.body ?? '{}')) as { refreshToken?: string };
        refreshes.push(refreshToken);
        if (options.refresh) return options.refresh(refreshToken);
        return json(200, { accessToken: refreshedFor[refreshToken ?? 'r0'], refreshToken: `${refreshToken}-rotated` });
      }
      seen.push(authorization);
      sent();
      if (authorization !== (initial.accessToken ? bearer(initial.accessToken) : undefined)) return json(200, { ok: true });
      await released;
      return json(firstStatus, firstBody);
    }) as typeof fetch;
    const http: HttpClient = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'android', deviceName: 'Test' },
      cookieRefresh: options.cookie,
      fetch: fetchImpl,
      tokenStore: options.tokenStore,
      onSessionExpired: () => expired++,
      ...(options.recover
        ? {
            recover: (_error: ApiError, accessToken: string) => {
              asked.push(accessToken);
              return options.recover!(http);
            },
          }
        : {}),
    });
    void http.tokens.set(initial);
    const edit = () => http.request('PATCH', '/x', { body: { name: 'A' } });
    return { http, seen, refreshes, asked, release, firstSent, edit, expired: () => expired };
  }

  it('a 401 with no sign-in, sign-out or profile switch in between is refreshed and sent again once', async () => {
    const { seen, refreshes, edit, expired } = setup({ released: true });
    await expect(edit()).resolves.toEqual({ ok: true });
    expect(seen).toEqual([bearer(robin), bearer(jwt('robin', 'refreshed'))]);
    expect(refreshes).toEqual(['r0']);
    expect(expired()).toBe(0);
  });

  it('a 401 answered after a sign-in, profile switch or sign-out is not refreshed, not sent again and expires nothing', async () => {
    const changes: Array<[string, (http: HttpClient) => Promise<void>]> = [
      [
        'sign-out, then sign-in as Bea',
        async (http) => {
          await http.clearTokens();
          await http.storeTokens({ accessToken: jwt('bea', 'login'), refreshToken: 'rB' });
        },
      ],
      ['profile switch (keeps the refresh token)', (http) => http.storeTokens({ accessToken: jwt('robin', 'sam') })],
      ['sign-out', (http) => http.clearTokens()],
    ];
    for (const [label, change] of changes) {
      const { http, seen, refreshes, release, firstSent, edit, expired } = setup();
      const pending = edit();
      await firstSent;
      await change(http);
      release();
      await expect(pending, label).rejects.toMatchObject({ status: 401 });
      expect(seen, label).toEqual([bearer(robin)]);
      expect(refreshes, label).toEqual([]);
      expect(expired(), label).toBe(0);
    }
  });

  it('a 401 answered while a sign-in is still being written (slow keychain) is not refreshed either', async () => {
    let written!: () => void;
    const keychain = new Promise<void>((resolve) => (written = resolve));
    let stored: StoredTokens = { accessToken: null, refreshToken: null };
    const slow: TokenStore = {
      get: () => stored,
      set: async (tokens) => {
        if (tokens.accessToken !== robin) await keychain;
        stored = tokens;
      },
      clear: () => {
        stored = { accessToken: null, refreshToken: null };
      },
    };
    const { http, seen, refreshes, release, firstSent, edit, expired } = setup({ tokenStore: slow });
    const pending = edit();
    await firstSent;
    // The stored token is still Robin's, but the sign-in as Bea has begun: the 401 is Robin's session's.
    const signIn = http.storeTokens({ accessToken: jwt('bea', 'login'), refreshToken: 'rB' });
    release();
    await expect(pending).rejects.toMatchObject({ status: 401 });
    written();
    await signIn;
    expect(seen).toEqual([bearer(robin)]);
    expect(refreshes).toEqual([]);
    expect(expired()).toBe(0);
    expect(await http.tokens.get()).toEqual({ accessToken: jwt('bea', 'login'), refreshToken: 'rB' });
  });

  it('a 401 or refusal answered while a sign-in, sign-out or profile selection started since is in flight stands', async () => {
    // e.g. the viewer picked another profile: the server switched already, its answer is still on its way, and a
    // token refreshed now would carry the new profile.
    for (const first of [undefined, [403, refusal] as [number, unknown]]) {
      const label = first ? 'refusal' : '401';
      const { http, seen, refreshes, asked, release, firstSent, edit, expired } = setup({ first, recover: async () => true });
      const pending = edit();
      await firstSent;
      let settle!: () => void;
      const change = http.changeIdentity(() => new Promise<void>((resolve) => (settle = resolve)));
      release();
      await expect(pending, label).rejects.toMatchObject({ status: first ? 403 : 401 });
      expect(seen, label).toEqual([bearer(robin)]);
      expect(refreshes, label).toEqual([]);
      expect(asked, label).toEqual([]);
      expect(expired(), label).toBe(0);
      settle();
      await change;
    }
  });

  it('a change that settled without storing anything (wrong password or PIN) does not count; one’s own requests are sent again', async () => {
    const { http, seen, refreshes, release, firstSent, edit } = setup();
    const pending = edit();
    await firstSent;
    const wrongPin = new ApiError(403, 'invalid_pin', 'Wrong PIN');
    await expect(http.changeIdentity(() => Promise.reject(wrongPin))).rejects.toBe(wrongPin);
    release();
    await expect(pending).resolves.toEqual({ ok: true });
    expect(seen).toEqual([bearer(robin), bearer(jwt('robin', 'refreshed'))]);
    expect(refreshes).toEqual(['r0']);

    // A request sent once the change has started (e.g. the profile selection itself) is refreshed and sent again.
    const second = setup({ released: true });
    await expect(second.http.changeIdentity(() => second.edit())).resolves.toEqual({ ok: true });
    expect(second.seen).toEqual([bearer(robin), bearer(jwt('robin', 'refreshed'))]);
  });

  it('a profile switch made while the refresh is in flight: the request is not sent again', async () => {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const { http, seen, refreshes, edit } = setup({
      released: true,
      refresh: async () => {
        await answered;
        return new Response(JSON.stringify({ accessToken: jwt('robin', 'refreshed') }), { status: 200 });
      },
    });
    const pending = edit();
    await vi.waitFor(() => expect(refreshes).toHaveLength(1));
    await http.storeTokens({ accessToken: jwt('robin', 'sam') });
    answer();
    await expect(pending).rejects.toMatchObject({ status: 401 });
    expect(seen).toEqual([bearer(robin)]);
    expect((await http.tokens.get()).accessToken).toBe(jwt('robin', 'sam'));
  });

  it('a refresh that brings another account (cookie mode: another tab signed in as Bea): the 401 stands', async () => {
    const bea = jwt('bea', 'other-tab');
    const { http, seen, edit, expired } = setup({
      cookie: true,
      released: true,
      initial: { accessToken: robin, refreshToken: null },
      refresh: () => new Response(JSON.stringify({ accessToken: bea }), { status: 200 }),
    });
    await expect(edit()).rejects.toMatchObject({ status: 401 });
    expect(seen).toEqual([bearer(robin)]);
    expect((await http.tokens.get()).accessToken).toBe(bea);
    expect(expired()).toBe(0);
  });

  it('a refusal recover fixed with another account’s token stands, decided from the tokens alone', async () => {
    // e.g. a cookie-mode refresh brought Bea's session and /auth/me cannot be read: nothing is asked of the server.
    const { seen, asked, edit } = setup({
      released: true,
      first: [403, refusal],
      recover: async (http) => {
        await http.tokens.set({ accessToken: jwt('bea', 'refreshed'), refreshToken: null });
        return true;
      },
    });
    await expect(edit()).rejects.toMatchObject({ status: 403, details: { reason: 'restricted_profile' } });
    expect(asked).toEqual([robin]);
    expect(seen).toEqual([bearer(robin)]);
  });

  it('fails closed: not sent again when it went out without a token, or either token’s account cannot be read', async () => {
    const cases: Array<[string, Parameters<typeof setup>[0]]> = [
      ['sent without a token', { released: true, initial: { accessToken: null, refreshToken: 'r0' } }],
      ['sent with a token that is not a JWT', { released: true, initial: { accessToken: 'opaque', refreshToken: 'r0' } }],
      [
        'the refreshed token is not a JWT',
        { released: true, refresh: () => new Response(JSON.stringify({ accessToken: 'opaque-refreshed' })) },
      ],
    ];
    for (const [label, options] of cases) {
      const { http, seen, refreshes, edit, expired } = setup(options);
      const before = (await http.tokens.get()).accessToken;
      await expect(edit(), label).rejects.toMatchObject({ status: 401 });
      expect(seen, label).toHaveLength(1);
      // The session is still refreshed, for the requests that follow.
      expect(refreshes, label).toEqual(['r0']);
      expect((await http.tokens.get()).accessToken, label).not.toBe(before);
      expect(expired(), label).toBe(0);
    }

    const opaqueRefusal = setup({
      released: true,
      first: [403, refusal],
      initial: { accessToken: 'opaque', refreshToken: 'r0' },
      recover: async () => true,
    });
    await expect(opaqueRefusal.edit()).rejects.toMatchObject({ status: 403 });
    expect(opaqueRefusal.asked).toEqual([]);
    expect(opaqueRefusal.seen).toEqual([bearer('opaque')]);
  });

  it('asks recover with the token the refused request was last sent with: the refreshed one after a 401', async () => {
    const refreshed = jwt('robin', 'refreshed');
    const recovered = jwt('robin', 'recovered');
    const seen: Array<string | undefined> = [];
    const asked: Array<string> = [];
    const answers: Record<string, [number, unknown]> = {
      [bearer(robin)]: [401, { error: { code: 'unauthorized', message: 'Expired' } }],
      [bearer(refreshed)]: [403, refusal],
      [bearer(recovered)]: [200, { ok: true }],
    };
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (path === '/auth/refresh') return new Response(JSON.stringify({ accessToken: refreshed, refreshToken: 'r1' }));
      seen.push(authorization);
      const [status, body] = answers[authorization ?? ''] ?? [500, {}];
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    const http: HttpClient = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'android', deviceName: 'Test' },
      fetch: fetchImpl,
      recover: async (_error, accessToken) => {
        asked.push(accessToken);
        // e.g. `SessionStore.recoverRefusedProfile`: replaces the refused token when it is still the stored one.
        if ((await http.tokens.get()).accessToken !== accessToken) return false;
        await http.tokens.set({ accessToken: recovered, refreshToken: 'r2' });
        return true;
      },
    });
    await http.tokens.set({ accessToken: robin, refreshToken: 'r0' });
    await expect(http.request('PATCH', '/x', { body: {} })).resolves.toEqual({ ok: true });
    expect(asked).toEqual([refreshed]);
    expect(seen).toEqual([bearer(robin), bearer(refreshed), bearer(recovered)]);
  });
});

describe('a 401 answered after another request already refreshed the token', () => {
  const expired = jwt('robin', 'expired');
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  /**
   * Holds `expired`; a request sent with it is answered 401 once its `answer(path)` is called, with any other token
   * 200. The n-th `/auth/refresh` is answered `refresh(n)`.
   */
  function setup(refresh: (n: number) => Response, options: { cookie?: boolean } = {}) {
    const pending = new Map<string, () => void>();
    const seen: Array<{ path: string; authorization: string | undefined }> = [];
    const refreshes: Array<string | undefined> = [];
    let expiredCalls = 0;
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      const authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (path === '/auth/refresh') {
        refreshes.push((JSON.parse(String(init?.body ?? '{}')) as { refreshToken?: string }).refreshToken);
        return refresh(refreshes.length);
      }
      seen.push({ path, authorization });
      if (authorization !== bearer(expired)) return json(200, { path });
      await new Promise<void>((resolve) => pending.set(path, resolve));
      return json(401, { error: { code: 'unauthorized', message: 'Expired' } });
    }) as typeof fetch;
    const http = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'web', deviceName: 'Test' },
      cookieRefresh: options.cookie,
      fetch: fetchImpl,
      onSessionExpired: () => expiredCalls++,
    });
    void http.tokens.set({ accessToken: expired, refreshToken: options.cookie ? null : 'r0' });
    const answer = async (path: string) => {
      await vi.waitFor(() => expect(pending.has(path)).toBe(true));
      pending.get(path)!();
    };
    return { http, seen, refreshes, answer, expired: () => expiredCalls };
  }

  it('is sent again with the token stored by then, without refreshing once more', async () => {
    // E.g. slow requests sent together: their 401s arrive one after another, each after the previous refresh.
    const refreshed = (n: number) => jwt('robin', `refreshed-${n}`);
    const { http, seen, refreshes, answer, expired: sessionExpired } = setup((n) =>
      json(200, { accessToken: refreshed(n), refreshToken: `r${n}` }),
    );
    const paths = ['/a', '/b', '/c', '/d', '/e'];
    const requests = paths.map((path) => http.request('GET', path));
    for (const [i, path] of paths.entries()) {
      await answer(path);
      await expect(requests[i]).resolves.toEqual({ path });
    }
    expect(refreshes).toEqual(['r0']);
    expect(seen.filter((s) => s.authorization === bearer(expired))).toHaveLength(5);
    expect(seen.filter((s) => s.authorization === bearer(refreshed(1)))).toHaveLength(5);
    expect(sessionExpired()).toBe(0);
  });

  it('refreshes when the replacement is refused as well (it expired meanwhile too), and reports a rejected refresh', async () => {
    // /a and /b go out with T0; /a's 401 refreshes to T1. /b's 401 arrives so late that T1 has expired as well.
    for (const rejected of [false, true]) {
      const label = rejected ? 'the refresh is rejected' : 'the refresh succeeds';
      const t0 = jwt('robin', 't0');
      const accepted = new Set<string>();
      const held = new Map<string, () => void>();
      const sends: Array<[string, number]> = [];
      let refreshes = 0;
      let sessionExpired = 0;
      const fetchImpl = (async (input: unknown, init?: RequestInit) => {
        const path = new URL(String(input)).pathname.replace('/api/v1', '');
        if (path === '/auth/refresh') {
          if (++refreshes > 1 && rejected) return json(401, { error: { code: 'unauthorized', message: 'Revoked' } });
          const token = jwt('robin', `t${refreshes}`);
          accepted.add(token);
          return json(200, { accessToken: token, refreshToken: `r${refreshes}` });
        }
        const token = (init?.headers as Record<string, string>).authorization?.replace('Bearer ', '') ?? '';
        if (token === t0) await new Promise<void>((resolve) => held.set(path, resolve));
        const status = accepted.has(token) ? 200 : 401;
        sends.push([path, status]);
        return status === 200 ? json(200, { path }) : json(401, { error: { code: 'unauthorized', message: 'Expired' } });
      }) as typeof fetch;
      const http = new HttpClient({
        baseUrl: 'https://watch.example.com',
        identity: { platform: 'android', deviceName: 'Test' },
        fetch: fetchImpl,
        onSessionExpired: () => sessionExpired++,
      });
      await http.tokens.set({ accessToken: t0, refreshToken: 'r0' });
      const a = http.request('GET', '/a');
      const b = http.request('GET', '/b').catch((err: unknown) => err);
      await vi.waitFor(() => expect(held.size).toBe(2));
      held.get('/a')!();
      await expect(a, label).resolves.toEqual({ path: '/a' });
      accepted.clear(); // e.g. 15 minutes later
      held.get('/b')!();
      const sendsOfB = () => sends.filter(([path]) => path === '/b').map(([, status]) => status);
      if (rejected) {
        await expect(b, label).resolves.toMatchObject({ status: 401 });
        expect(sendsOfB(), label).toEqual([401, 401]);
        expect(await http.tokens.get(), label).toEqual({ accessToken: null, refreshToken: null });
        expect(sessionExpired, label).toBe(1);
      } else {
        await expect(b, label).resolves.toEqual({ path: '/b' });
        expect(sendsOfB(), label).toEqual([401, 401, 200]);
        expect(sessionExpired, label).toBe(0);
      }
      expect(refreshes, label).toBe(2);
    }
  });

  it('fails closed: not sent again, nor refreshed, when the token stored by then is another account’s, or none', async () => {
    const cases: Array<[string, Response, StoredTokens]> = [
      // Cookie mode: another tab of the browser signed in as Bea.
      ['another account', json(200, { accessToken: jwt('bea', 'other-tab') }), { accessToken: jwt('bea', 'other-tab'), refreshToken: null }],
      ['rejected (the tokens were cleared)', json(401, { error: { code: 'unauthorized', message: 'Revoked' } }), { accessToken: null, refreshToken: null }],
    ];
    for (const [label, refreshAnswer, after] of cases) {
      const { http, seen, refreshes, answer } = setup(() => refreshAnswer.clone(), { cookie: true });
      const first = http.request('GET', '/a').catch((err: unknown) => err);
      const late = http.request('GET', '/b').catch((err: unknown) => err);
      await answer('/a');
      await expect(first, label).resolves.toMatchObject({ status: 401 });
      expect(await http.tokens.get(), label).toEqual(after);
      await answer('/b');
      await expect(late, label).resolves.toMatchObject({ status: 401 });
      expect(refreshes, label).toHaveLength(1);
      expect(seen.filter((s) => s.path === '/b'), label).toHaveLength(1);
    }
  });

  it('one request is sent at most four times and costs at most two refreshes, `recover` included', async () => {
    // The worst case: its 401 arrives after another request's refresh (T1), which has expired too; its own refresh
    // (T2) is refused for the profile (403), and `recover` refreshes once more (T3), which is refused as well.
    const token = (n: number) => jwt('robin', `t${n}`);
    const refusal = { error: { code: 'forbidden', message: 'Refused', details: { reason: 'restricted_profile' } } };
    const sends: string[] = [];
    let refreshes = 0;
    let http!: HttpClient;
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      if (path === '/auth/refresh') return json(200, { accessToken: token(++refreshes + 1), refreshToken: `r${refreshes}` });
      const sentWith = (init?.headers as Record<string, string>).authorization?.replace('Bearer ', '') ?? '';
      sends.push(sentWith);
      // Meanwhile another request's refresh (which keeps the generation) replaced the token.
      if (sentWith === token(0)) await http.tokens.set({ accessToken: token(1), refreshToken: 'r0' });
      return sentWith === token(0) || sentWith === token(1)
        ? json(401, { error: { code: 'unauthorized', message: 'Expired' } })
        : json(403, refusal);
    }) as typeof fetch;
    http = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'android', deviceName: 'Test' },
      fetch: fetchImpl,
      recover: () => http.refresh(),
    });
    await http.tokens.set({ accessToken: token(0), refreshToken: 'r0' });
    await expect(http.request('PATCH', '/x', { body: {} })).rejects.toMatchObject({ status: 403 });
    expect(sends).toEqual([token(0), token(1), token(2), token(3)]);
    expect(refreshes).toBe(2);
  });
});

describe('a refresh that fails', () => {
  const robin = jwt('robin', 'expired');
  const envelope = (code: string) => ({ error: { code, message: code } });

  /** Holds `robin` / `r0`; every request is answered 401, `/auth/refresh` by `refresh()`. */
  function setup(refresh: () => Response | Promise<Response>) {
    let expired = 0;
    const fetchImpl = (async (input: unknown) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      if (path === '/auth/refresh') return refresh();
      return new Response(JSON.stringify(envelope('unauthorized')), { status: 401 });
    }) as typeof fetch;
    const http = new HttpClient({
      baseUrl: 'https://watch.example.com',
      identity: { platform: 'android', deviceName: 'Test' },
      fetch: fetchImpl,
      onSessionExpired: () => expired++,
    });
    void http.tokens.set({ accessToken: robin, refreshToken: 'r0' });
    return { http, expired: () => expired };
  }

  const answer = (status: number, body: unknown) => () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

  it('keeps the tokens unless the server rejected it (offline, 5xx, 429, other 4xx such as a proxy while restarting)', async () => {
    const failures: Array<[string, () => Response | Promise<Response>]> = [
      ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['400', answer(400, envelope('validation_error'))],
      ['404 (proxy)', answer(404, '404 page not found')],
      ['404', answer(404, envelope('not_found'))],
      ['408', answer(408, 'Request Timeout')],
      ['409', answer(409, envelope('conflict'))],
      ['413', answer(413, 'Payload Too Large')],
      ['422', answer(422, envelope('unprocessable'))],
      ['429', answer(429, envelope('rate_limited'))],
      ['500', answer(500, envelope('internal_error'))],
      ['502', answer(502, 'Bad Gateway')],
      ['503', answer(503, envelope('service_unavailable'))],
      ['504', answer(504, 'Gateway Timeout')],
      ['403 without the API envelope (proxy / firewall)', answer(403, 'Forbidden')],
      ['403 of another kind', answer(403, envelope('forbidden'))],
      ['200 without tokens (captive portal)', answer(200, '<html>Sign in to the Wi-Fi</html>')],
    ];
    for (const [label, refresh] of failures) {
      const { http, expired } = setup(refresh);
      // The request fails with its own error; the session is reported (it checks whether the tokens are gone).
      await expect(http.request('GET', '/x'), label).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
      expect(await http.tokens.get(), label).toEqual({ accessToken: robin, refreshToken: 'r0' });
      expect(expired(), label).toBe(1);
      await expect(http.refresh(), label).resolves.toBe(false);
      expect(await http.tokens.get(), label).toEqual({ accessToken: robin, refreshToken: 'r0' });
    }
  });

  it('clears them when the server rejected it: 401 or 403 account_disabled', async () => {
    const rejections: Array<[string, () => Response]> = [
      ['401', answer(401, envelope('unauthorized'))],
      ['401 without the envelope', answer(401, 'Unauthorized')],
      ['403 account_disabled', answer(403, envelope('account_disabled'))],
    ];
    for (const [label, refresh] of rejections) {
      const { http, expired } = setup(refresh);
      await expect(http.request('GET', '/x'), label).rejects.toMatchObject({ status: 401 });
      expect(await http.tokens.get(), label).toEqual({ accessToken: null, refreshToken: null });
      expect(expired(), label).toBe(1);
    }
    expect(isRefreshRejection(new ApiError(403, 'account_disabled', 'x'))).toBe(true);
    expect(isRefreshRejection(new ApiError(404, 'not_found', 'x'))).toBe(false);
    expect(isRefreshRejection(new TypeError('Failed to fetch'))).toBe(false);
  });

  it('isRefreshRejection narrows only what it is true for: another ApiError keeps its type (checked by `tsc`)', () => {
    // As a guard for any `ApiError`, TypeScript would narrow a 503 to `never` here and refuse `err.status`.
    const next = (err: ApiError) => (isRefreshRejection(err) ? `sign in again (${err.status})` : `retry later (${err.status})`);
    expect(next(new ApiError(503, 'service_unavailable', 'Down'))).toBe('retry later (503)');
    expect(next(new ApiError(403, 'forbidden', 'Refused'))).toBe('retry later (403)');
    expect(next(new ApiError(401, 'unauthorized', 'Revoked'))).toBe('sign in again (401)');
  });
});

describe('tokenGeneration', () => {
  it('changes with an explicit auth.refresh() (it stores tokens), not with the transparent refresh', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ accessToken: jwt('robin', 'n'), refreshToken: 'r2' }), { status: 200 })) as typeof fetch;
    const http = new HttpClient({ baseUrl: 'https://x.example', identity: { platform: 'android', deviceName: 'T' }, fetch: fetchImpl });
    await http.tokens.set({ accessToken: jwt('robin', 'a'), refreshToken: 'r1' });
    const start = http.tokenGeneration;
    await http.refresh();
    expect(http.tokenGeneration).toBe(start);
    await new AuthApi(http).refresh();
    expect(http.tokenGeneration).not.toBe(start);
  });

  it('changes with resyncTokens, which refreshes once the refresh in flight is done: earlier requests are not sent again', async () => {
    // E.g. the server switched the session's profile for a selection whose answer was dropped.
    const held: Array<() => void> = [];
    const sends: Array<string | undefined> = [];
    let refreshes = 0;
    const fetchImpl = (async (input: unknown, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '');
      await new Promise<void>((resolve) => held.push(resolve));
      if (path === '/auth/refresh') {
        refreshes++;
        return new Response(JSON.stringify({ accessToken: jwt('robin', `switched-${refreshes}`), refreshToken: `r${refreshes}` }), { status: 200 });
      }
      sends.push((init?.headers as Record<string, string>).authorization);
      return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Expired' } }), { status: 401 });
    }) as typeof fetch;
    const http = new HttpClient({ baseUrl: 'https://x.example', identity: { platform: 'android', deviceName: 'T' }, fetch: fetchImpl });
    await http.tokens.set({ accessToken: jwt('robin', 'a'), refreshToken: 'r0' });
    const release = async (n: number) => {
      await vi.waitFor(() => expect(held.length).toBeGreaterThanOrEqual(n));
      held[n - 1]!();
    };
    const start = http.tokenGeneration;
    const request = http.request('GET', '/x').catch((err: unknown) => err); // held: 1
    const inFlight = http.refresh(); // held: 2
    const resynced = http.resyncTokens();
    await release(2);
    await expect(inFlight).resolves.toBe(true);
    await release(3); // the resync's own refresh, sent after the one in flight
    await expect(resynced).resolves.toBe(true);
    expect(http.tokenGeneration).not.toBe(start);
    expect(await http.tokens.get()).toEqual({ accessToken: jwt('robin', 'switched-2'), refreshToken: 'r2' });
    await release(1);
    await expect(request).resolves.toMatchObject({ status: 401 });
    expect(sends).toEqual([bearer(jwt('robin', 'a'))]);
    expect(refreshes).toBe(2);
  });
});
