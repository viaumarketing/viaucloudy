import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StreamLimitDetails } from '@viaucloudy/contracts';
import type { App } from '../../app';
import { devices, sessions } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';
import { createTestContext, type TestContext } from '../../../test/helpers';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { PlaybackApi } from '../../../../../packages/api-client/src/playback';
import { BROWSER_CAPS, sampleVideo, seedLibrary, seedShow } from './test-support';

/** A `fetch` that routes into `app.inject`. */
function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      payload: init?.body as string | undefined,
    });
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    return new Response(res.statusCode === 204 ? null : res.rawPayload, { status: res.statusCode, headers });
  };
}

describe('api-client PlaybackApi ↔ server', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('start → heartbeat → next → stop → offline sync → switch, with typed errors', async () => {
    const mp4 = await sampleVideo(t, 'client.mp4');
    const u = await t.createUser({ plan: { slug: 'solo', maxStreams: 1 } });
    const lib = await seedLibrary(t, 'shows');
    const { title, episodes } = await seedShow(t, {
      libraryId: lib.id,
      episodes: [
        { season: 1, episode: 1, file: mp4 },
        { season: 1, episode: 2, file: mp4 },
      ],
    });
    const http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'web', deviceName: 'Browser' }, fetch: injectFetch(t.app) });
    await http.storeTokens({ accessToken: u.token });
    const api = new PlaybackApi(http);

    const info = await api.start({ titleId: title.id, capabilities: BROWSER_CAPS });
    expect(info.episode?.id).toBe(episodes[0]!.id);
    expect(info.method).toBe('direct_play');
    expect(await api.progress(info.sessionId, { positionMs: 1_000, state: 'playing', bandwidthKbps: 20_000 })).toEqual({ ok: true });
    expect(await api.next(title.id, episodes[0]!.id)).toMatchObject({ episodeId: episodes[1]!.id, label: 'S1:E2' });
    expect(await api.next(title.id)).toMatchObject({ episodeId: episodes[0]!.id });

    const switched = await api.switch(info.sessionId, { subtitle: null, positionMs: 1_500 });
    expect(switched.sessionId).toBe(info.sessionId);
    expect(switched.startPositionMs).toBe(1_500);

    const stopped = await api.stop(info.sessionId, { positionMs: 2_000 });
    expect(stopped).toEqual({ ok: true, nextEpisode: expect.objectContaining({ episodeId: episodes[1]!.id }) });
    expect(await api.syncOfflineProgress([{ titleId: title.id, episodeId: episodes[1]!.id, positionMs: 500, durationMs: 12_000, watchedAt: new Date().toISOString() }])).toEqual({ ok: true });
    expect(await api.next(title.id)).toMatchObject({ episodeId: episodes[1]!.id });

    // Typed errors: the device slot is free again, a second device is not.
    const err = await api.start({ titleId: '00000000-0000-4000-8000-000000000000', capabilities: BROWSER_CAPS }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    const again = await api.start({ titleId: title.id, capabilities: BROWSER_CAPS });
    expect(again.sessionId).not.toBe(info.sessionId);

    const [tv] = await t.db.insert(devices).values({ userId: u.user.id, name: 'Living room TV', platform: 'android_tv' }).returning();
    const [tvSession] = await t.db
      .insert(sessions)
      .values({ userId: u.user.id, deviceId: tv!.id, profileId: u.profileId, refreshTokenHash: sha256(randomToken()), expiresAt: new Date(Date.now() + 86_400_000) })
      .returning();
    const tvHttp = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'android_tv', deviceName: 'TV' }, fetch: injectFetch(t.app) });
    await tvHttp.storeTokens({
      accessToken: await t.app.services.tokens.signAccess({ sub: u.user.id, role: u.user.role, sid: tvSession!.id, did: tv!.id, pid: u.profileId }),
    });
    const limit = await new PlaybackApi(tvHttp).start({ titleId: title.id, capabilities: BROWSER_CAPS }).catch((e: unknown) => e);
    expect(limit).toBeInstanceOf(ApiError);
    expect((limit as ApiError).is('stream_limit_reached')).toBe(true);
    expect((limit as ApiError).details as StreamLimitDetails).toEqual({
      maxStreams: 1,
      activeSessions: [{ deviceName: 'Test device', profileName: expect.any(String), titleName: title.title }],
    });
  });
});
