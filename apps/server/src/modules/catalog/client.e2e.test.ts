import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  GenreList,
  HistoryPage,
  HomeResponse,
  NewAndPopularResponse,
  PersonDetail,
  RowPage,
  SearchResponse,
  SeasonEpisodes,
  TitleCardList,
  TitleCardPage,
  TitleDetail,
} from '@viaucloudy/contracts';
import type { App } from '../../app';
import { createTestContext, type TestContext } from '../../../test/helpers';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { CatalogApi } from '../../../../../packages/api-client/src/catalog';
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { daysAgo, seedCollection, seedCredit, seedHistory, seedLibrary, seedMovie, seedPerson, seedProgress, seedShow } from './catalog.fixtures';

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

describe('api-client CatalogApi ↔ server', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  async function clientFor(token: string): Promise<CatalogApi> {
    const http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'android_tv', deviceName: 'TV' }, fetch: injectFetch(t.app) });
    await http.storeTokens({ accessToken: token });
    return new CatalogApi(http);
  }

  it('drives every catalog endpoint through the typed client', async () => {
    const u = await t.createUser();
    const api = await clientFor(u.token);
    const movies = await seedLibrary(t, { type: 'movies' });
    const shows = await seedLibrary(t, { type: 'shows' });
    const inception = await seedMovie(t, movies, { title: 'Inception', genres: ['Science Fiction', 'Action'], popularity: 80, addedAt: daysAgo(100) });
    const arrival = await seedMovie(t, movies, { title: 'Arrival', genres: ['Science Fiction'], popularity: 60, addedAt: daysAgo(100) });
    await seedMovie(t, movies, { title: 'Heat', genres: ['Action'], popularity: 40, addedAt: daysAgo(100) });
    const bb = await seedShow(t, shows, { title: 'Breaking Bad', genres: ['Drama'], popularity: 90, addedAt: daysAgo(100), seasons: [{ number: 1, episodes: 3 }] });
    const nolan = await seedPerson(t, 'Christopher Nolan');
    await seedCredit(t, inception.id, nolan.id, 'director');
    const staffPicks = await seedCollection(t, { name: 'Staff Picks', titleIds: [arrival.id, inception.id] });
    await seedProgress(t, { profileId: u.profileId, titleId: bb.show.id, episodeId: bb.ep(1, 1).id, positionMs: 600_000, durationMs: 2_700_000, updatedAt: daysAgo(3) });
    await seedHistory(t, { profileId: u.profileId, titleId: inception.id, watchedAt: daysAgo(1) });
    await seedHistory(t, { profileId: u.profileId, titleId: bb.show.id, episodeId: bb.ep(1, 1).id, watchedAt: daysAgo(2) });

    // Home & rows (responses also re-validated against the shared contracts).
    const home = HomeResponse.parse(await api.home());
    expect(home.rows[0]).toMatchObject({ id: 'continue', kind: 'continue_watching' });
    expect(home.rows.map((r) => r.id)).toContain(`collection:${staffPicks.id}`);
    expect(home.rows.map((r) => r.id)).toContain(`because:${inception.id}`);
    const moviesHome = HomeResponse.parse(await api.home('movies'));
    expect(moviesHome.rows.flatMap((r) => r.items).every((i) => i.type === 'movie')).toBe(true);
    const firstPage = RowPage.parse(await api.row('genre:science-fiction@movies', { limit: 1 }));
    expect(firstPage).toMatchObject({ id: 'genre:science-fiction@movies', title: 'Science Fiction Movies', kind: 'genre' });
    expect(firstPage.items.map((i) => i.title)).toEqual(['Inception']);
    const nextPage = RowPage.parse(await api.row('genre:science-fiction@movies', { cursor: firstPage.nextCursor, limit: 1 }));
    expect(nextPage.items.map((i) => i.title)).toEqual(['Arrival']);
    expect(nextPage.nextCursor).toBeNull();
    expect((await api.row(`collection:${staffPicks.id}`)).items.map((i) => i.title)).toEqual(['Arrival', 'Inception']);
    expect((await api.row('top10')).items[0]!.rank).toBe(1);
    const np = NewAndPopularResponse.parse(await api.newAndPopular());
    expect(np.rows.map((r) => r.id)).toEqual(['top10@movies', 'top10@shows']); // nothing new or coming

    // Browse & genres
    const browse1 = TitleCardPage.parse(await api.browse({ type: 'movies', genre: 'action', sort: 'title', limit: 1 }));
    expect(browse1.items.map((i) => i.title)).toEqual(['Heat']);
    const browse2 = await api.browse({ type: 'movies', genre: 'action', sort: 'title', limit: 1, cursor: browse1.nextCursor });
    expect(browse2.items.map((i) => i.title)).toEqual(['Inception']);
    expect((await api.browse()).items).toHaveLength(4);
    expect(GenreList.parse(await api.genres('shows')).map((g) => g.slug)).toEqual(['drama']);
    expect((await api.genres()).map((g) => g.name)).toEqual(['Action', 'Drama', 'Science Fiction']);

    // Titles
    const detail = TitleDetail.parse(await api.title(bb.show.id));
    expect(detail.playTarget).toMatchObject({ episodeId: bb.ep(1, 1).id, label: 'Resume S1:E1', positionMs: 600_000 });
    expect(detail.seasons.map((s) => s.seasonNumber)).toEqual([1]);
    const season = SeasonEpisodes.parse(await api.season(bb.show.id, 1));
    expect(season.episodes.map((e) => e.positionMs)).toEqual([600_000, null, null]);
    expect(TitleCardList.parse(await api.similar(inception.id, { limit: 1 })).map((c) => c.title)).toEqual(['Arrival']);
    expect(await api.rate(inception.id, 'love')).toEqual({ ok: true });
    expect((await api.title(inception.id)).userState.rating).toBe('love');
    expect(await api.rate(inception.id, null)).toEqual({ ok: true });
    expect((await api.title(inception.id)).userState.rating).toBeNull();

    // Search & people
    const results = SearchResponse.parse(await api.search('incepton', { limit: 5 }));
    expect(results.results[0]!.title).toBe('Inception');
    const popular = await api.search('');
    expect(popular.results[0]!.title).toBe('Breaking Bad');
    expect((await api.search('nolan')).people.map((p) => p.name)).toEqual(['Christopher Nolan']);
    expect(PersonDetail.parse(await api.person(nolan.id)).titles.map((x) => x.title)).toEqual(['Inception']);

    // My List, Continue Watching, history
    expect(await api.addToMyList(arrival.id)).toEqual({ ok: true });
    expect(await api.addToMyList(inception.id)).toEqual({ ok: true });
    const list1 = await api.myList({ limit: 1 });
    expect(list1.items.map((i) => i.title)).toEqual(['Inception']);
    expect((await api.myList({ limit: 1, cursor: list1.nextCursor })).items.map((i) => i.title)).toEqual(['Arrival']);
    expect(await api.removeFromMyList(arrival.id)).toEqual({ ok: true });
    expect((await api.myList()).items.map((i) => i.title)).toEqual(['Inception']);
    expect(await api.hideFromContinueWatching(bb.show.id)).toEqual({ ok: true });
    expect((await api.home()).rows.map((r) => r.id)).not.toContain('continue');
    const history1 = HistoryPage.parse(await api.history({ limit: 1 }));
    expect(history1.items.map((h) => h.title)).toEqual(['Inception']);
    const history2 = await api.history({ limit: 1, cursor: history1.nextCursor });
    expect(history2.items.map((h) => h.episodeLabel)).toEqual(['S1:E1 · Episode 1.1']);
    expect(history2.nextCursor).toBeNull();
  });

  it('surfaces error codes as ApiError', async () => {
    const u = await t.createUser();
    const api = await clientFor(u.token);
    const missing = '00000000-0000-4000-8000-000000000000';
    await expect(api.title(missing)).rejects.toMatchObject({ status: 404, code: 'not_found' });
    await expect(api.addToMyList(missing)).rejects.toBeInstanceOf(ApiError);
    await expect(api.row('genre:nope')).rejects.toMatchObject({ status: 404 });
    await expect(api.row('top10', { cursor: 'garbage' })).rejects.toMatchObject({ status: 400, code: 'validation_failed' });

    const noProfile = await clientFor(u.accountToken);
    await expect(noProfile.home()).rejects.toMatchObject({ status: 403, code: 'profile_required' });
    const unpaid = await clientFor((await t.createUser({ plan: null })).token);
    await expect(unpaid.search('x')).rejects.toMatchObject({ status: 403, code: 'subscription_required' });
  });
});
