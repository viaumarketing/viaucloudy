import { describe, expect, it } from 'vitest';
import { SERVED_IMAGE_WIDTHS } from '@viaucloudy/contracts';
import { ApiError, HttpClient, type StoredTokens, type TokenStore } from './http';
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
    const recovered: Array<{ code: string; accessToken: string | null }> = [];
    let decision: () => Promise<boolean> = async () => {
      await http.tokens.set({ accessToken: 'new', refreshToken: null });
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
    void http.tokens.set({ accessToken: 'old', refreshToken: null });
    return { http, seen, recovered, decide: (next: () => Promise<boolean>) => (decision = next) };
  }

  it('sends the request once more, with the token stored by then, when recover resolves true', async () => {
    const { http, seen, recovered } = setup((auth) => (auth === 'Bearer new' ? [200, { ok: true }] : [403, refusal]));
    await expect(http.request('PATCH', '/profiles/p1', { body: { name: 'A' } })).resolves.toEqual({ ok: true });
    expect(recovered).toEqual([{ code: 'forbidden', accessToken: 'old' }]);
    expect(seen.map((s) => s.authorization)).toEqual(['Bearer old', 'Bearer new']);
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
        if (path === '/auth/refresh') return json(200, { accessToken: 'refreshed', refreshToken: 'r1' });
        seen.push(authorization);
        sent();
        if (authorization !== 'Bearer old') return json(200, { ok: true });
        await released;
        return json(403, refusal);
      }) as typeof fetch;
      const asked: Array<string | null> = [];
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
      void http.tokens.set({ accessToken: 'old', refreshToken: 'r0' });
      const edit = () => http.request('PATCH', '/profiles/p1', { body: { name: 'A' } });
      return { http, seen, asked, release, firstSent, edit };
    }

    it('a refusal answered after a sign-in, profile switch or sign-out stands: not asked, not sent with the new tokens', async () => {
      const changes: Array<(http: HttpClient) => Promise<void>> = [
        (http) => http.storeTokens({ accessToken: 'another-account', refreshToken: 'r-other' }), // sign-in
        (http) => http.storeTokens({ accessToken: 'another-profile' }), // profile switch (keeps the refresh token)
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
        expect(seen).toEqual(['Bearer old']);
      }
    });

    it('a switch made while recover runs is caught too; a refresh keeps the generation and the request is sent again', async () => {
      const switched = setup(async (http) => {
        await http.storeTokens({ accessToken: 'another-profile' });
        return true;
      });
      switched.release();
      await expect(switched.edit()).rejects.toMatchObject({ status: 403 });
      expect(switched.asked).toEqual(['old']);
      expect(switched.seen).toEqual(['Bearer old']);

      const refreshed = setup((http) => http.refresh());
      const before = refreshed.http.tokenGeneration;
      refreshed.release();
      await expect(refreshed.edit()).resolves.toEqual({ ok: true });
      expect(refreshed.http.tokenGeneration).toBe(before);
      expect(refreshed.seen).toEqual(['Bearer old', 'Bearer refreshed']);
    });

    it('a request that read its token while a sign-in was still being written (slow keychain) is not sent again', async () => {
      let written!: () => void;
      const keychain = new Promise<void>((resolve) => (written = resolve));
      let stored: StoredTokens = { accessToken: null, refreshToken: null };
      const slow: TokenStore = {
        get: () => stored,
        set: async (tokens) => {
          if (tokens.accessToken !== 'old') await keychain;
          stored = tokens;
        },
        clear: () => {
          stored = { accessToken: null, refreshToken: null };
        },
      };
      const { http, seen, asked, release, firstSent, edit } = setup(async () => true, slow);
      const signIn = http.storeTokens({ accessToken: 'another-account', refreshToken: 'r-other' });
      const pending = edit(); // sent with `old`: the sign-in is not written yet
      await firstSent;
      written();
      await signIn;
      release();
      await expect(pending).rejects.toMatchObject({ status: 403 });
      expect(asked).toEqual([]);
      expect(seen).toEqual(['Bearer old']);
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
});
