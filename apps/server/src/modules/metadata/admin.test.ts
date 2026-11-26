import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../app';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, titles } from '../../db/schema';
import type { InlineJobQueue } from '../../services/jobs';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { MetadataApi } from '../../../../../packages/api-client/src/metadata';
import { METADATA_JOBS } from './service';
import { createLibrary, createTitle, fixture, TMDB_V3_KEY, useFakeProviders } from './test-support';

/** `fetch` that routes into app.inject (drives the real api-client against the routes). */
function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: init?.headers as Record<string, string>,
      payload: init?.body as string | undefined,
    });
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    return new Response(res.statusCode === 304 ? null : res.rawPayload, { status: res.statusCode, headers });
  };
}

describe('metadata: admin endpoints', () => {
  let t: TestContext;
  let admin: TestUser;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    (t.jobs as InlineJobQueue).autoRun = true;
    admin = await t.createUser({ role: 'admin', plan: null });
    user = await t.createUser();
  });

  const call = (token: string | null, method: 'GET' | 'POST', url: string, payload?: object) =>
    t.app.inject({ method, url: `/api/v1${url}`, headers: token ? t.bearer(token) : {}, ...(payload ? { payload } : {}) });
  const getTitle = async (id: string) => (await t.db.query.titles.findFirst({ where: eq(titles.id, id) }))!;

  it('requires an admin for every admin endpoint (401 anonymous, 403 regular users)', async () => {
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny' });
    const routes: Array<['GET' | 'POST', string, object?]> = [
      ['GET', '/admin/metadata/status'],
      ['GET', `/admin/titles/${movie.id}/match-candidates`],
      ['POST', `/admin/titles/${movie.id}/match`, { provider: 'tmdb', providerId: 10378 }],
      ['POST', `/admin/titles/${movie.id}/refresh`, {}],
      ['POST', '/admin/metadata/refresh-all', {}],
    ];
    for (const [method, url, body] of routes) {
      expect((await call(null, method, url, body)).statusCode, url).toBe(401);
      const res = await call(user.token, method, url, body);
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code).toBe('forbidden');
    }
  });

  it('GET /admin/metadata/status tests both providers', async () => {
    let res = await call(admin.accountToken, 'GET', '/admin/metadata/status');
    expect(res.json()).toEqual({ tmdb: { configured: false, ok: false }, tvdb: { configured: false, ok: false } });

    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    res = await call(admin.accountToken, 'GET', '/admin/metadata/status');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ tmdb: { configured: true, ok: true }, tvdb: { configured: true, ok: true } });
    expect(fake.callsTo(/\/3\/authentication/)).toHaveLength(1);
    expect(fake.callsTo(/\/v4\/login/)).toHaveLength(1);

    // Wrong keys → configured but not ok, with the provider's reason.
    await t.app.services.settings.set('metadata.tmdbApiKey', 'ffffffffffffffffffffffffffffffff');
    fake.tvdbApiKey = 'rotated';
    res = await call(admin.accountToken, 'GET', '/admin/metadata/status');
    const body = res.json();
    expect(body.tmdb).toMatchObject({ configured: true, ok: false, error: expect.stringMatching(/Invalid API key/) });
    expect(body.tvdb).toMatchObject({ configured: true, ok: false, error: expect.stringMatching(/TVDB rejected/) });
    // System info reflects configured providers through the service.
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/system/info' })).json().metadata).toEqual({ tmdb: true, tvdb: true });
  });

  it('GET match-candidates defaults to the title name/year and the library provider', async () => {
    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    const shows = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: shows.id, type: 'show', title: 'Fleabag', year: 2016 });

    let res = await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([expect.objectContaining({ provider: 'tvdb', providerId: 318226, title: 'Fleabag', year: 2016 })]);
    expect(fake.callsTo(/\/v4\/search\?/)[0]!.url.searchParams.get('query')).toBe('Fleabag');

    res = await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates?q=fleabag&provider=tmdb`);
    expect(res.json().map((c: { providerId: number }) => c.providerId)).toEqual([67070, 37284]);
    expect(fake.callsTo(/\/3\/search\/tv/)[0]!.url.searchParams.get('first_air_date_year')).toBeNull(); // custom query → no stored year

    expect((await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates?provider=imdb`)).statusCode).toBe(400);
    expect((await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates?year=12`)).statusCode).toBe(400);
    expect((await call(admin.accountToken, 'GET', '/admin/titles/not-a-uuid/match-candidates')).statusCode).toBe(400);
    const missing = await call(admin.accountToken, 'GET', '/admin/titles/00000000-0000-4000-8000-000000000000/match-candidates');
    expect(missing.statusCode).toBe(404);
  });

  it('GET match-candidates → 503 when the provider is not configured, 400 for TVDB movies', async () => {
    await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny' });
    let res = await call(admin.accountToken, 'GET', `/admin/titles/${movie.id}/match-candidates`);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('metadata_not_configured');
    res = await call(admin.accountToken, 'GET', `/admin/titles/${movie.id}/match-candidates?provider=tvdb`);
    expect(res.statusCode).toBe(400);
  });

  it('GET match-candidates follows the library strategy: a TVDB library without a TVDB key searches TMDB', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const shows = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: shows.id, type: 'show', title: 'Fleabag' });
    const res = await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates`);
    expect(res.statusCode).toBe(200);
    expect(res.json()[0]).toMatchObject({ provider: 'tmdb', providerId: 67070, type: 'show' });
    expect(fake.calls.some((c) => c.url.host === 'api4.thetvdb.com')).toBe(false);
    // An explicit provider is still honoured (and reported as not configured).
    const explicit = await call(admin.accountToken, 'GET', `/admin/titles/${show.id}/match-candidates?provider=tvdb`);
    expect(explicit.statusCode).toBe(503);
  });

  it('provider outages answer 502 metadata_provider_error and never echo the API key', async () => {
    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    fake.intercept(/api\.themoviedb\.org/, (c) => {
      throw new TypeError(`fetch failed for ${c.url.href}`, { cause: { code: 'ECONNREFUSED' } });
    });
    fake.intercept(/api4\.thetvdb\.com/, () => new Response('<html>Bad gateway</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny' });

    const res = await call(admin.accountToken, 'GET', `/admin/titles/${movie.id}/match-candidates`);
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code: 'metadata_provider_error', message: 'TMDB is unreachable: ECONNREFUSED' });

    const status = await call(admin.accountToken, 'GET', '/admin/metadata/status');
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({
      tmdb: { configured: true, ok: false, error: 'TMDB is unreachable: ECONNREFUSED' },
      tvdb: { configured: true, ok: false, error: expect.stringMatching(/^TVDB login failed/) },
    });
    expect(status.body).not.toContain(TMDB_V3_KEY);
    expect(res.body).not.toContain(TMDB_V3_KEY);

    // A refresh during the outage marks the title failed (it is retried by the daily job) and never throws.
    expect((await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/refresh`, {})).statusCode).toBe(200);
    expect((await getTitle(movie.id)).metadataStatus).toBe('failed');
  });

  it('POST match pins the title (locked), replaces the previous identity and audits', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    // A wrong automatic match with stale artwork / ids.
    const movie = await createTitle(t, {
      libraryId: lib.id,
      title: 'Bunny',
      tmdbId: 503213,
      imdbId: 'tt0000001',
      tagline: 'Wrong movie tagline',
      posterKey: `tmdb_${'1'.repeat(40)}`,
      metadataStatus: 'matched',
    });
    const res = await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/match`, { provider: 'tmdb', providerId: 10378 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const row = await getTitle(movie.id);
    expect(row).toMatchObject({ title: 'Big Buck Bunny', tmdbId: 10378, imdbId: 'tt1254207', isLocked: true, metadataStatus: 'matched' });
    expect(row.tagline).toBe('The story of a giant rabbit with a heart bigger than himself.');
    expect(row.posterKey).not.toBe(`tmdb_${'1'.repeat(40)}`);
    const [audit] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, 'metadata.match'), eq(auditLog.targetId, movie.id)));
    expect(audit).toMatchObject({ actorUserId: admin.user.id, targetType: 'title' });
    expect(JSON.parse(audit!.meta!)).toEqual({ provider: 'tmdb', providerId: 10378 });
  });

  it('POST match with an unknown id → 404 and the previous state is restored', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Bunny', tmdbId: 503213, metadataStatus: 'matched' });
    const res = await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/match`, { provider: 'tmdb', providerId: 424242 });
    expect(res.statusCode).toBe(404);
    expect(await getTitle(movie.id)).toMatchObject({ tmdbId: 503213, isLocked: false, metadataStatus: 'matched' });
  });

  it('POST match validates provider, body and configuration', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Bunny' });
    const url = `/admin/titles/${movie.id}/match`;
    expect((await call(admin.accountToken, 'POST', url, { provider: 'tmdb', providerId: -1 })).statusCode).toBe(400);
    expect((await call(admin.accountToken, 'POST', url, { provider: 'imdb', providerId: 1 })).statusCode).toBe(400);
    expect((await call(admin.accountToken, 'POST', url, { provider: 'tvdb', providerId: 318226 })).statusCode).toBe(400); // movie
    const shows = await createLibrary(t, { type: 'shows' });
    const show = await createTitle(t, { libraryId: shows.id, type: 'show', title: 'Fleabag' });
    const res = await call(admin.accountToken, 'POST', `/admin/titles/${show.id}/match`, { provider: 'tvdb', providerId: 318226 });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('metadata_not_configured');
    const missing = await call(admin.accountToken, 'POST', '/admin/titles/00000000-0000-4000-8000-000000000000/match', { provider: 'tmdb', providerId: 10378 });
    expect(missing.statusCode).toBe(404);
  });

  it('POST match with a TVDB id in a TMDB library pins the identity and still matches', async () => {
    await useFakeProviders(t, { tmdb: true, tvdb: true });
    const shows = await createLibrary(t, { type: 'shows', metadataProvider: 'tmdb' });
    const show = await createTitle(t, { libraryId: shows.id, type: 'show', title: 'Flea bag', tmdbId: 37284 });
    const res = await call(admin.accountToken, 'POST', `/admin/titles/${show.id}/match`, { provider: 'tvdb', providerId: 318226 });
    expect(res.statusCode).toBe(200);
    expect(await getTitle(show.id)).toMatchObject({ title: 'Fleabag', tvdbId: 318226, tmdbId: 67070, metadataProvider: 'tmdb', isLocked: true });
  });

  it('POST refresh refreshes one title (force honoured) and 404s unknown titles', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    let res = await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/refresh`, {});
    expect(res.statusCode).toBe(200);
    expect((await getTitle(movie.id)).metadataStatus).toBe('matched');

    await t.db.update(titles).set({ overview: 'Admin text', isLocked: true }).where(eq(titles.id, movie.id));
    await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/refresh`, {});
    expect((await getTitle(movie.id)).overview).toBe('Admin text');
    res = await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/refresh`, { force: true });
    expect(res.statusCode).toBe(200);
    expect((await getTitle(movie.id)).overview).toMatch(/Big Buck Bunny/);

    // Body is optional.
    res = await t.app.inject({ method: 'POST', url: `/api/v1/admin/titles/${movie.id}/refresh`, headers: t.bearer(admin.accountToken) });
    expect(res.statusCode).toBe(200);
    const audits = await t.db.select().from(auditLog).where(and(eq(auditLog.action, 'metadata.refresh'), eq(auditLog.targetId, movie.id)));
    expect(audits).toHaveLength(4);
    expect(audits.every((a) => a.actorUserId === admin.user.id && a.targetType === 'title')).toBe(true);
    expect(audits.map((a) => JSON.parse(a.meta!).force).sort()).toEqual([false, false, false, true]);
    expect((await call(admin.accountToken, 'POST', '/admin/titles/00000000-0000-4000-8000-000000000000/refresh', {})).statusCode).toBe(404);
    expect((await call(admin.accountToken, 'POST', `/admin/titles/${movie.id}/refresh`, { force: 'yes' })).statusCode).toBe(400);
  });

  it('POST refresh-all queues every title (or one library) as jobs', async () => {
    await useFakeProviders(t, { tmdb: true });
    const movies = await createLibrary(t);
    const shows = await createLibrary(t, { type: 'shows', metadataProvider: 'tmdb' });
    const a = await createTitle(t, { libraryId: movies.id, title: 'Big Buck Bunny', year: 2008 });
    const b = await createTitle(t, { libraryId: movies.id, title: 'Unknown Home Video' });
    const c = await createTitle(t, { libraryId: shows.id, type: 'show', title: 'Fleabag' });
    const jobs = t.jobs as InlineJobQueue;

    jobs.autoRun = false;
    const before = jobs.enqueued.length;
    let res = await call(admin.accountToken, 'POST', '/admin/metadata/refresh-all', { libraryId: movies.id, force: true });
    expect(res.json()).toEqual({ ok: true, queued: 2 });
    const queued = jobs.enqueued.slice(before);
    expect(queued.every((j) => j.name === METADATA_JOBS.refreshTitle)).toBe(true);
    expect(queued.map((j) => j.data)).toEqual(expect.arrayContaining([{ titleId: a.id, force: true }, { titleId: b.id, force: true }]));

    jobs.autoRun = true;
    res = await t.app.inject({ method: 'POST', url: '/api/v1/admin/metadata/refresh-all', headers: t.bearer(admin.accountToken) });
    expect(res.json()).toEqual({ ok: true, queued: 3 });
    await jobs.drain();
    expect((await getTitle(a.id)).metadataStatus).toBe('matched');
    expect((await getTitle(b.id)).metadataStatus).toBe('unmatched');
    expect((await getTitle(c.id)).metadataStatus).toBe('matched');
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'metadata.refresh_all'))).toHaveLength(2);

    expect((await call(admin.accountToken, 'POST', '/admin/metadata/refresh-all', { libraryId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
  });

  it('api-client MetadataApi drives every route', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'web', deviceName: 'Admin' }, fetch: injectFetch(t.app) });
    await http.storeTokens({ accessToken: admin.accountToken });
    const api = new MetadataApi(http);
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });

    expect(await api.status()).toEqual({ tmdb: { configured: true, ok: true }, tvdb: { configured: false, ok: false } });
    const candidates = await api.matchCandidates(movie.id, { q: 'Big Buck Bunny', year: 2008 });
    expect(candidates[0]).toMatchObject({ provider: 'tmdb', providerId: 10378, title: 'Big Buck Bunny', year: 2008 });
    expect(candidates[0]!.overview).toBe(fixture('tmdb/search-movie-big-buck-bunny.json').results[0].overview);
    expect(await api.match(movie.id, { provider: 'tmdb', providerId: 10378 })).toEqual({ ok: true });
    expect(await api.refreshTitle(movie.id, { force: true })).toEqual({ ok: true });
    (t.jobs as InlineJobQueue).autoRun = false;
    expect(await api.refreshAll()).toEqual({ ok: true, queued: 1 });

    const { posterKey } = await getTitle(movie.id);
    const url = api.imageUrl(posterKey, 300, 'jpeg')!;
    expect(url).toBe(`http://nas.local/api/v1/images/${posterKey}?w=342&format=jpeg`);
    expect(api.imageUrl(posterKey)).toBe(`http://nas.local/api/v1/images/${posterKey}`);
    expect(api.imageUrl(null, 342)).toBeNull();
    const img = await injectFetch(t.app)(url);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');

    await expect(api.match('00000000-0000-4000-8000-000000000000', { provider: 'tmdb', providerId: 10378 })).rejects.toBeInstanceOf(ApiError);
    expect(fake.calls.length).toBeGreaterThan(0);
    expect(TMDB_V3_KEY).toHaveLength(32);
  });
});
