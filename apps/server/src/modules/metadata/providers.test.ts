import { describe, expect, it } from 'vitest';
import { HttpRequester, networkErrorMessage, ProviderAuthError, ProviderError, ProviderNotFoundError, redactSecrets } from './http';
import { TmdbClient } from './tmdb-client';
import { mapTmdbMovie, mapTmdbTv } from './tmdb-mapper';
import { TvdbClient } from './tvdb-client';
import { mapTvdbSeries } from './tvdb-mapper';
import { FakeProviders, fixture, TMDB_V3_KEY, TMDB_V4_TOKEN, TVDB_KEY } from './test-support';

const requester = (fake: FakeProviders, opts: { concurrency?: number; maxRetries?: number } = {}) =>
  new HttpRequester({ fetch: fake.fetch, sleep: fake.sleep, baseDelayMs: 100, ...opts });

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('TMDB client', () => {
  it('sends a v3 key as api_key and a v4 token as a bearer header', async () => {
    const fake = new FakeProviders();
    await new TmdbClient(TMDB_V3_KEY, requester(fake)).testCredentials();
    await new TmdbClient(TMDB_V4_TOKEN, requester(fake)).testCredentials();
    const [v3, v4] = fake.callsTo(/\/3\/authentication/);
    expect(v3!.url.searchParams.get('api_key')).toBe(TMDB_V3_KEY);
    expect(v3!.headers.get('authorization')).toBeNull();
    expect(v4!.url.searchParams.has('api_key')).toBe(false);
    expect(v4!.headers.get('authorization')).toBe(`Bearer ${TMDB_V4_TOKEN}`);
  });

  it('maps 401 / 404 / 5xx to typed provider errors', async () => {
    const fake = new FakeProviders();
    await expect(new TmdbClient('ffffffffffffffffffffffffffffffff', requester(fake)).testCredentials()).rejects.toBeInstanceOf(ProviderAuthError);
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake, { maxRetries: 0 }));
    await expect(client.movie(999999, 'en')).rejects.toBeInstanceOf(ProviderNotFoundError);
    fake.intercept(/\/3\/movie\/10378/, () => json({ status_message: 'Internal error' }, 500));
    await expect(client.movie(10378, 'en')).rejects.toMatchObject({ name: 'ProviderError', status: 500 });
    await expect(client.movie(10378, 'en')).rejects.toBeInstanceOf(ProviderError);
  });

  it('requests details with appended credits/videos/certifications/images in the library language', async () => {
    const fake = new FakeProviders();
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake));
    await client.movie(10378, 'de');
    await client.tv(67070, 'en');
    const [movie, tv] = fake.calls;
    expect(movie!.url.searchParams.get('append_to_response')).toBe('credits,videos,release_dates,images,external_ids');
    expect(movie!.url.searchParams.get('include_image_language')).toBe('de,en,null');
    expect(movie!.url.searchParams.get('language')).toBe('de');
    expect(tv!.url.searchParams.get('append_to_response')).toBe('credits,aggregate_credits,videos,content_ratings,images,external_ids');
    expect(tv!.url.searchParams.get('include_image_language')).toBe('en,null');
  });

  it('retries 429 honouring Retry-After, and 5xx with exponential backoff', async () => {
    const fake = new FakeProviders();
    fake.intercept(/\/3\/search\/movie/, () => json(fixture('tmdb/error-429.json'), 429, { 'retry-after': '2' }), 1);
    fake.intercept(/\/3\/search\/movie/, () => json({}, 503), 2);
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake));
    const results = await client.searchMovie('Big Buck Bunny', { year: 2008 });
    expect(results.map((r) => r.id)).toEqual([10378, 1209872]);
    expect(fake.callsTo(/\/3\/search\/movie/)).toHaveLength(4);
    expect(fake.sleeps[0]).toBe(2000); // Retry-After
    expect(fake.sleeps[1]).toBeGreaterThanOrEqual(200); // 100 * 2^1 (+ jitter)
    expect(fake.sleeps[2]).toBeGreaterThanOrEqual(400);
  });

  it('gives up after the retry budget and retries network failures', async () => {
    const fake = new FakeProviders();
    fake.intercept(/\/3\/genre/, () => json({}, 502));
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake, { maxRetries: 2 }));
    await expect(client.genres('movie')).rejects.toMatchObject({ status: 502 });
    expect(fake.callsTo(/\/3\/genre/)).toHaveLength(3);

    const flaky = new FakeProviders();
    flaky.intercept(/\/3\/tv\/67070$/, () => Promise.reject(new TypeError('fetch failed')), 1);
    const details = await new TmdbClient(TMDB_V3_KEY, requester(flaky)).tv(67070, 'en');
    expect(details.name).toBe('Fleabag');
  });

  it('caches search results and genre lists in memory', async () => {
    const fake = new FakeProviders();
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake));
    await client.searchTv('Fleabag', { year: 2016 });
    await client.searchTv('Fleabag', { year: 2016 });
    await client.searchTv('Fleabag', { year: 2017 });
    await client.genres('show');
    await client.genres('show');
    expect(fake.callsTo(/\/3\/search\/tv/)).toHaveLength(2);
    expect(fake.callsTo(/\/3\/genre\/tv/)).toHaveLength(1);
  });

  it('limits concurrent requests per provider', async () => {
    const fake = new FakeProviders();
    let active = 0;
    let peak = 0;
    fake.intercept(/\/3\/tv\/67070\/season/, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return json(fixture('tmdb/tv-67070-season-1.json'));
    });
    const client = new TmdbClient(TMDB_V3_KEY, requester(fake, { concurrency: 3 }));
    await Promise.all(Array.from({ length: 12 }, () => client.season(67070, 1, 'en')));
    expect(peak).toBe(3);
  });
});

describe('TVDB client', () => {
  it('logs in once, caches the token and re-logs in on 401', async () => {
    const fake = new FakeProviders();
    const client = new TvdbClient(TVDB_KEY, null, requester(fake));
    await client.seriesExtended(318226);
    await client.search('Fleabag');
    expect(fake.callsTo(/\/v4\/login/)).toHaveLength(1);
    const login = fake.callsTo(/\/v4\/login/)[0]!;
    expect(JSON.parse(login.body!)).toEqual({ apikey: TVDB_KEY });

    fake.tvdbToken = 'rotated-token'; // server-side expiry: the cached token is now rejected
    const series = await client.seriesExtended(318226);
    expect(series.name).toBe('Fleabag');
    expect(fake.callsTo(/\/v4\/login/)).toHaveLength(2);
  });

  it('sends the subscriber PIN and reports bad credentials', async () => {
    const fake = new FakeProviders();
    fake.tvdbPin = '4321';
    await new TvdbClient(TVDB_KEY, '4321', requester(fake)).testCredentials();
    await expect(new TvdbClient(TVDB_KEY, null, requester(fake)).testCredentials()).rejects.toBeInstanceOf(ProviderAuthError);
    await expect(new TvdbClient('wrong', '4321', requester(fake)).seriesExtended(318226)).rejects.toThrow(/rejected/);
  });

  it('paginates episodes via links.next', async () => {
    const fake = new FakeProviders();
    const episodes = await new TvdbClient(TVDB_KEY, null, requester(fake)).seriesEpisodes(318226, 'eng');
    expect(episodes).toHaveLength(12);
    expect(fake.callsTo(/episodes\/default\/eng/).map((c) => c.url.searchParams.get('page'))).toEqual(['0', '1']);
  });

  it('throws not-found for unknown series and searches with type/year', async () => {
    const fake = new FakeProviders();
    const client = new TvdbClient(TVDB_KEY, null, requester(fake));
    await expect(client.seriesExtended(1)).rejects.toBeInstanceOf(ProviderNotFoundError);
    const results = await client.search('Fleabag', { year: 2016 });
    expect(results.map((r) => r.tvdb_id)).toEqual(['318226']);
    const call = fake.callsTo(/\/v4\/search\?/)[0]!;
    expect(call.url.searchParams.get('type')).toBe('series');
    expect(call.url.searchParams.get('year')).toBe('2016');
  });
});

describe('provider mappers', () => {
  const ctx = { language: 'en', country: 'US' };

  it('maps a TMDB movie: certification per country, PNG logo, textless backdrop, titled thumb, official trailer', () => {
    const englishGenres = new Map<number, string>(fixture('tmdb/genre-movie-list.json').genres.map((g: { id: number; name: string }) => [g.id, g.name]));
    const m = mapTmdbMovie(fixture('tmdb/movie-10378.json'), ctx, { englishGenres, collection: fixture('tmdb/collection-1309867.json') });
    expect(m).toMatchObject({
      tmdbId: 10378,
      imdbId: 'tt1254207',
      title: 'Big Buck Bunny',
      releaseDate: '2008-05-30',
      runtimeMinutes: 10,
      countries: ['NL'],
      studios: ['Blender Foundation', 'Blender Institute'],
      contentRatings: { US: 'PG', GB: 'U', NL: 'AL', DE: '0' },
      trailerYoutubeKey: 'YE7VzlLtp-4',
    });
    expect(m.genres.map((g) => g.slug)).toEqual(['animation', 'comedy', 'family']);
    expect(m.images.logo?.id).toBe('/gGl0QjZ2jIyBnGfXyD1qSsQ1x5N.png'); // the higher-voted SVG is skipped
    expect(m.images.backdrop?.id).toBe('/pZmSnI1xd6r7Gmr6ifMVyrQ1t4e.jpg'); // language-less
    expect(m.images.thumb?.id).toBe('/aF0SeTnDrc9Ml8GhxBsTN4M5ED4.jpg'); // has the title text
    expect(m.images.poster?.url).toBe('https://image.tmdb.org/t/p/original/i9jJzvoXET4D9pOkoEwncSdNNER.jpg');
    expect(m.credits.map((c) => `${c.role}:${c.name}`)).toEqual([
      'cast:Sacha Goedegebure',
      'cast:Jan Morgenstern',
      'director:Sacha Goedegebure',
      'writer:Sacha Goedegebure',
    ]);
    expect(m.collection).toMatchObject({ tmdbId: 1309867, name: 'Blender Open Movie Collection', sortOrder: 1 });
  });

  it('maps a TMDB show with aggregate credits and seasons', () => {
    const m = mapTmdbTv(fixture('tmdb/tv-67070.json'), ctx, {
      englishGenres: new Map(),
      seasons: [fixture('tmdb/tv-67070-season-1.json'), fixture('tmdb/tv-67070-season-2.json')],
    });
    expect(m).toMatchObject({ tvdbId: 318226, imdbId: 'tt5687612', status: 'Ended', endDate: '2019-04-08', runtimeMinutes: 27 });
    expect(m.contentRatings.US).toBe('TV-MA');
    expect(m.studios).toEqual(['BBC Three', 'BBC One', 'Example Streaming', 'Two Brothers Pictures']);
    expect(m.credits.filter((c) => c.role === 'cast')).toHaveLength(8);
    expect(m.credits.find((c) => c.name === 'Andrew Scott')?.character).toBe('The Priest');
    expect(m.credits.filter((c) => c.role !== 'cast').map((c) => `${c.role}:${c.name}`)).toEqual([
      'creator:Phoebe Waller-Bridge',
      'director:Harry Bradbeer',
      'director:Tim Kirkby',
      'writer:Phoebe Waller-Bridge',
    ]);
    expect(m.seasons?.map((s) => [s.seasonNumber, s.name])).toEqual([
      [1, 'Series 1'],
      [2, 'Series 2'],
    ]);
    expect(m.episodes).toHaveLength(12);
  });

  it('maps a TVDB series: translations, artwork types, ratings, remote ids, aired-order seasons only', () => {
    const series = fixture('tvdb/series-318226-extended.json').data;
    const episodes = [...fixture('tvdb/series-318226-episodes-default-eng-page0.json').data.episodes, ...fixture('tvdb/series-318226-episodes-default-eng-page1.json').data.episodes];
    const m = mapTvdbSeries(series, { language: 'de', country: 'DE' }, { episodes });
    expect(m).toMatchObject({ tvdbId: 318226, tmdbId: 67070, imdbId: 'tt5687612', status: 'Ended', countries: ['GB'], originalLanguage: 'en' });
    expect(m.overview).toMatch(/Meerschweinchen/);
    expect(m.contentRatings).toEqual({ US: 'TV-MA', GB: '15' });
    expect(m.images.poster?.url).toBe('https://artworks.thetvdb.com/banners/posters/318226-2.jpg'); // German poster
    expect(m.images.backdrop?.url).toBe('https://artworks.thetvdb.com/banners/fanart/original/318226-1.jpg');
    expect(m.images.thumb?.url).toBe('https://artworks.thetvdb.com/banners/fanart/original/318226-2.jpg');
    expect(m.images.logo).toBeNull(); // no clearlogo on TVDB → cross-fill candidate
    expect(m.trailerYoutubeKey).toBe('pmYb1xX1lp8');
    expect(m.studios.slice(0, 2)).toEqual(['BBC Three', 'BBC One']);
    // Season 0 has no episodes and the DVD-order season is ignored.
    expect(m.seasons?.map((s) => [s.seasonNumber, s.tvdbId, s.airDate])).toEqual([
      [1, 674232, '2016-07-21'],
      [2, 760198, '2019-03-04'],
    ]);
    expect(m.credits.map((c) => c.role)).toEqual(['cast', 'cast', 'cast', 'cast', 'cast', 'cast', 'creator', 'director', 'writer']);
    expect(m.credits[0]).toMatchObject({ name: 'Phoebe Waller-Bridge', character: 'Fleabag', tvdbId: 412339 });
  });

  it('drops values that would overflow the database columns instead of failing the refresh', () => {
    const series = fixture('tvdb/series-318226-extended.json').data;
    const [ep] = fixture('tvdb/series-318226-episodes-default-eng-page0.json').data.episodes;
    const m = mapTvdbSeries({ ...series, averageRuntime: 1_000_000 }, ctx, {
      episodes: [
        { ...ep, id: 1, seasonNumber: 1, number: 40_000 }, // > smallint
        { ...ep, id: 2, seasonNumber: 70_000, number: 1 },
        { ...ep, id: 3, seasonNumber: 1, number: 2, runtime: 99_999 },
        { ...ep, id: 4, seasonNumber: 1, number: -1 },
      ],
    });
    expect(m.runtimeMinutes).toBeNull();
    expect(m.episodes?.map((e) => [e.seasonNumber, e.episodeNumber, e.runtimeMinutes])).toEqual([[1, 2, null]]);
    expect(m.seasons?.map((s) => s.seasonNumber)).toEqual([1]);

    const tv = fixture('tmdb/tv-67070.json');
    const season = fixture('tmdb/tv-67070-season-1.json');
    const t = mapTmdbTv({ ...tv, id: 3_000_000_000, episode_run_time: [50_000] }, ctx, {
      englishGenres: new Map(),
      seasons: [{ ...season, season_number: 99_999 }, { ...season, episodes: [{ ...season.episodes[0], episode_number: 1e6 }, season.episodes[1]] }],
    });
    expect(t.runtimeMinutes).toBe(26); // falls back to last_episode_to_air.runtime
    expect(t.seasons?.map((s) => s.seasonNumber)).toEqual([1]);
    expect(t.episodes?.map((e) => e.episodeNumber)).toEqual([2]);
  });
});

describe('provider error messages', () => {
  it('never carry credentials', () => {
    expect(redactSecrets(`GET https://api.themoviedb.org/3/movie/1?language=en&api_key=${TMDB_V3_KEY} failed`)).toBe(
      'GET https://api.themoviedb.org/3/movie/1?language=en&api_key=*** failed',
    );
    expect(redactSecrets(`authorization: Bearer ${TMDB_V4_TOKEN}`)).toBe('authorization: Bearer ***');
    expect(networkErrorMessage(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }))).toBe('ENOTFOUND');
    expect(networkErrorMessage(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe('request timed out');
    expect(networkErrorMessage(new Error(`boom ?api_key=${TMDB_V3_KEY}`))).toBe('boom ?api_key=***');
  });

  it('maps unreachable providers and non-JSON bodies to ProviderError', async () => {
    const fake = new FakeProviders();
    fake.intercept(/api\.themoviedb\.org/, () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    }, 1);
    const tmdb = new TmdbClient(TMDB_V3_KEY, requester(fake, { maxRetries: 0 }));
    await expect(tmdb.testCredentials()).rejects.toMatchObject({ name: 'ProviderError', provider: 'tmdb', message: 'TMDB is unreachable: ECONNRESET' });
    fake.intercept(/api\.themoviedb\.org/, () => new Response('<html>maintenance</html>', { status: 200 }), 1);
    await expect(tmdb.testCredentials()).rejects.toMatchObject({ name: 'ProviderError', message: 'TMDB returned an invalid response' });
    fake.intercept(/\/v4\/series\/318226\/extended/, () => new Response('not json', { status: 200 }), 1);
    const tvdb = new TvdbClient(TVDB_KEY, null, requester(fake, { maxRetries: 0 }));
    await expect(tvdb.seriesExtended(318226)).rejects.toMatchObject({ name: 'ProviderError', provider: 'tvdb', message: 'TVDB returned an invalid response' });
  });
});
