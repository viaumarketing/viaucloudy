import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS_SECRET_MASK } from '@viaucloudy/contracts';
import type { App } from '../../app';
import { createTestContext, type TestContext } from '../../../test/helpers';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { AdminApi } from '../../../../../packages/api-client/src/admin';
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { seedLibrary, seedMovie, seedPlayback, seedShow } from './test-support';

/** A `fetch` that routes into `app.inject`. */
function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: init?.headers as Record<string, string>,
      payload: init?.body as string | undefined,
    });
    return new Response(res.statusCode === 204 ? null : res.rawPayload, {
      status: res.statusCode,
      headers: { 'content-type': String(res.headers['content-type'] ?? 'application/json') },
    });
  };
}

describe('api-client AdminApi ↔ server', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  async function clientFor(token: string): Promise<AdminApi> {
    const http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'web', deviceName: 'Admin' }, fetch: injectFetch(t.app) });
    await http.storeTokens({ accessToken: token });
    return new AdminApi(http);
  }

  it('drives every admin endpoint through the typed client', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const api = await clientFor(owner.token);
    const viewer = await t.createUser({ email: 'viewer@example.com' });
    const movies = await seedLibrary(t, 'movies');
    const shows = await seedLibrary(t, 'shows');
    const movie = await seedMovie(t, movies, { title: 'Arrival' });
    const show = await seedShow(t, shows, { title: 'Bluey' }, { seasons: [1] });
    const stream = await seedPlayback(t, viewer, movie.files[0]!);

    // Dashboard
    const stats = await api.stats();
    expect(stats.streams.active).toBe(1);
    expect(stats.library).toMatchObject({ movies: 1, shows: 1 });

    // Users
    const page = await api.listUsers({ q: 'viewer', limit: 10 });
    expect(page.items.map((u) => u.email)).toEqual(['viewer@example.com']);
    expect((await api.listUsers({ role: 'owner' })).items.map((u) => u.id)).toEqual([owner.user.id]);
    expect((await api.listUsers({ disabled: true })).items).toEqual([]);
    const paged = await api.listUsers({ limit: 1 });
    expect((await api.listUsers({ limit: 1, cursor: paged.nextCursor })).items).toHaveLength(1);
    expect((await api.getUser(viewer.user.id)).activeSessions).toHaveLength(1);
    const created = await api.createUser({ email: 'staff@example.com', password: 'a strong password', role: 'admin' });
    expect(created.role).toBe('admin');
    expect((await api.updateUser(created.id, { displayName: 'Staff' })).displayName).toBe('Staff');
    expect(await api.deleteUser(created.id)).toEqual({ ok: true });

    // Titles & episodes
    const titlesPage = await api.listTitles({ type: 'movie', sort: 'added', hidden: false, status: 'matched', libraryId: movies.id, q: 'arr' });
    expect(titlesPage.items.map((x) => x.title)).toEqual(['Arrival']);
    expect((await api.getTitle(show.title.id)).seasons).toHaveLength(1);
    expect(await api.updateTitle(movie.title.id, { contentRating: 'PG-13', genres: ['Sci-Fi'] })).toMatchObject({
      maturityLevel: 13,
      isLocked: true,
      genres: ['Sci-Fi'],
    });
    expect(await api.updateEpisode(show.episodes[0]!.id, { introStartMs: 1000, introEndMs: 30_000 })).toMatchObject({ introEndMs: 30_000 });

    // Collections
    const col = await api.createCollection({ name: 'Favourites', titleIds: [movie.title.id, show.title.id], showOnHome: true });
    expect(col.titleIds).toEqual([movie.title.id, show.title.id]);
    expect((await api.listCollections()).map((c) => c.id)).toEqual([col.id]);
    expect(await api.listCollections({ kind: 'tmdb' })).toEqual([]);
    expect((await api.getCollection(col.id)).titles).toHaveLength(2);
    expect((await api.updateCollection(col.id, { titleIds: [show.title.id] })).titleIds).toEqual([show.title.id]);
    expect(await api.deleteCollection(col.id)).toEqual({ ok: true });

    // Settings
    const settings = await api.updateSettings({ 'server.name': 'Client Test', 'metadata.tmdbApiKey': 'secret-from-client' });
    expect(settings.values).toMatchObject({ 'server.name': 'Client Test', 'metadata.tmdbApiKey': SETTINGS_SECRET_MASK });
    expect((await api.getSettings()).secretsSet).toContain('metadata.tmdbApiKey');

    // Streams, audit, jobs
    expect((await api.listSessions()).map((s) => s.id)).toEqual([stream.id]);
    expect(await api.stopSession(stream.id)).toEqual({ ok: true });
    const audit = await api.audit({ action: 'admin.collection', actorId: owner.user.id, limit: 5 });
    expect(audit.items.map((e) => e.action)).toEqual(['admin.collection.delete', 'admin.collection.update', 'admin.collection.create']);
    expect((await api.audit({ targetType: 'user', targetId: created.id })).items.length).toBeGreaterThan(0);
    expect(await api.jobs()).toEqual([]);
  });

  it('surfaces API errors with their codes', async () => {
    const user = await t.createUser();
    const api = await clientFor(user.token);
    const err = await api.stats().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
    expect((err as ApiError).code).toBe('forbidden');

    const owner = await t.createUser({ role: 'owner', plan: null });
    const ownerApi = await clientFor(owner.token);
    const conflict = await ownerApi.createUser({ email: user.user.email, password: 'a strong password' }).catch((e: unknown) => e);
    expect((conflict as ApiError).code).toBe('conflict');
  });
});
