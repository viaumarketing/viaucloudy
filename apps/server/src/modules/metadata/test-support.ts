import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { TestContext } from '../../../test/helpers';
import { libraries, titles } from '../../db/schema';
import type { FetchLike } from './http';
import type { MetadataModuleService } from './service';

/**
 * Test-only helpers: a fake TMDB / TVDB / image-CDN backend that serves the JSON fixtures in
 * test/fixtures/metadata (real API response shapes) and generates artwork on the fly. Never imported by
 * production code.
 */

const FIXTURES = path.resolve(__dirname, '../../../test/fixtures/metadata');

export const fixture = <T = any>(name: string): T => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8')) as T;

/** A v3 key (32 hex chars → api_key param) and a v4 read token (JWT → bearer). */
export const TMDB_V3_KEY = '0123456789abcdef0123456789abcdef';
export const TMDB_V4_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ2aWF1Y2xvdWR5LXRlc3QifQ.c2lnbmF0dXJl';
export const TVDB_KEY = 'b1c2d3e4-tvdb-project-key';

export interface FakeCall {
  method: string;
  url: URL;
  headers: Headers;
  body: string | null;
}

type Responder = (call: FakeCall) => Response | Promise<Response>;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json;charset=utf-8', ...headers } });

const imageCache = new Map<string, Buffer>();

/** JPEGs are 1000×1500, PNGs (logos) 800×310 with transparency. */
async function generatedImage(ext: 'jpg' | 'png'): Promise<Buffer> {
  const hit = imageCache.get(ext);
  if (hit) return hit;
  const buf =
    ext === 'png'
      ? await sharp({ create: { width: 800, height: 310, channels: 4, background: { r: 229, g: 9, b: 20, alpha: 0.6 } } }).png().toBuffer()
      : await sharp({ create: { width: 1000, height: 1500, channels: 3, background: { r: 20, g: 40, b: 90 } } }).jpeg().toBuffer();
  imageCache.set(ext, buf);
  return buf;
}

const TMDB_ROUTES: Array<[RegExp, string]> = [
  [/^\/3\/authentication$/, 'tmdb/authentication.json'],
  [/^\/3\/genre\/movie\/list$/, 'tmdb/genre-movie-list.json'],
  [/^\/3\/genre\/tv\/list$/, 'tmdb/genre-tv-list.json'],
  [/^\/3\/movie\/10378$/, 'tmdb/movie-10378.json'],
  [/^\/3\/collection\/1309867$/, 'tmdb/collection-1309867.json'],
  [/^\/3\/tv\/67070$/, 'tmdb/tv-67070.json'],
  [/^\/3\/tv\/67070\/season\/1$/, 'tmdb/tv-67070-season-1.json'],
  [/^\/3\/tv\/67070\/season\/2$/, 'tmdb/tv-67070-season-2.json'],
  [/^\/3\/tv\/67070\/external_ids$/, 'tmdb/tv-67070-external_ids.json'],
];

const TVDB_ROUTES: Array<[RegExp, string]> = [
  [/^\/v4\/series\/318226\/extended$/, 'tvdb/series-318226-extended.json'],
  [/^\/v4\/series\/318226\/artworks$/, 'tvdb/series-318226-artworks.json'],
  [/^\/v4\/search\/remoteid\/tt5687612$/, 'tvdb/search-remoteid-tt5687612.json'],
];

export class FakeProviders {
  readonly calls: FakeCall[] = [];
  readonly sleeps: number[] = [];
  tmdbCredentials = new Set([TMDB_V3_KEY, TMDB_V4_TOKEN]);
  tvdbApiKey = TVDB_KEY;
  tvdbPin: string | null = null;
  /** Token the fake TVDB accepts (login returns it). Change it to simulate an expired token. */
  tvdbToken: string = fixture('tvdb/login.json').data.token;
  private readonly overrides: Array<{ match: (c: FakeCall) => boolean; respond: Responder; remaining: number }> = [];

  readonly fetch: FetchLike = async (input, init = {}) => {
    const call: FakeCall = {
      method: (init.method ?? 'GET').toUpperCase(),
      url: new URL(input),
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : null,
    };
    this.calls.push(call);
    const override = this.overrides.find((o) => o.remaining > 0 && o.match(call));
    if (override) {
      override.remaining--;
      return override.respond(call);
    }
    switch (call.url.host) {
      case 'api.themoviedb.org':
        return this.tmdb(call);
      case 'api4.thetvdb.com':
        return this.tvdb(call);
      case 'image.tmdb.org':
      case 'artworks.thetvdb.com':
        return this.image(call);
      default:
        throw new TypeError(`fetch failed: unexpected host ${call.url.host}`);
    }
  };

  readonly sleep = async (ms: number): Promise<void> => {
    this.sleeps.push(ms);
  };

  /** Answer matching requests with `respond` (the first `times` matches). */
  intercept(match: RegExp | ((c: FakeCall) => boolean), respond: Responder, times = Number.POSITIVE_INFINITY): this {
    const fn = typeof match === 'function' ? match : (c: FakeCall) => match.test(c.url.href);
    this.overrides.push({ match: fn, respond, remaining: times });
    return this;
  }

  callsTo(pattern: RegExp): FakeCall[] {
    return this.calls.filter((c) => pattern.test(c.url.href));
  }

  private tmdb(call: FakeCall): Response {
    const key = call.url.searchParams.get('api_key');
    const auth = call.headers.get('authorization');
    const credential = key ?? (auth?.startsWith('Bearer ') ? auth.slice(7) : null);
    if (!credential || !this.tmdbCredentials.has(credential)) return json(fixture('tmdb/error-401.json'), 401);
    const p = call.url.pathname;
    const q = call.url.searchParams;

    if (p === '/3/search/movie' || p === '/3/search/tv') {
      const movie = p === '/3/search/movie';
      const query = (q.get('query') ?? '').toLowerCase();
      const file = movie ? (query.includes('bunny') ? 'tmdb/search-movie-big-buck-bunny.json' : null) : query.includes('fleabag') ? 'tmdb/search-tv-fleabag.json' : null;
      const data = file ? fixture(file) : { page: 1, results: [], total_pages: 0, total_results: 0 };
      // Like TMDB: the year parameters filter by release / first air year.
      const year = q.get(movie ? 'year' : 'first_air_date_year');
      if (year) {
        data.results = data.results.filter((r: { release_date?: string; first_air_date?: string }) =>
          (r.release_date ?? r.first_air_date ?? '').startsWith(year),
        );
      }
      data.total_results = data.results.length;
      return json(data);
    }
    if (p.startsWith('/3/find/')) {
      const id = decodeURIComponent(p.slice('/3/find/'.length));
      const source = q.get('external_source');
      if (source === 'imdb_id' && id === 'tt1254207') return json(fixture('tmdb/find-imdb-tt1254207.json'));
      if ((source === 'tvdb_id' && id === '318226') || (source === 'imdb_id' && id === 'tt5687612')) return json(fixture('tmdb/find-tvdb-318226.json'));
      return json({ movie_results: [], person_results: [], tv_results: [], tv_episode_results: [], tv_season_results: [] });
    }
    const route = TMDB_ROUTES.find(([re]) => re.test(p));
    return route ? json(fixture(route[1])) : json(fixture('tmdb/error-404.json'), 404);
  }

  private tvdb(call: FakeCall): Response {
    const p = call.url.pathname;
    if (p === '/v4/login' && call.method === 'POST') {
      const body = JSON.parse(call.body ?? '{}') as { apikey?: string; pin?: string };
      if (body.apikey !== this.tvdbApiKey || (this.tvdbPin !== null && body.pin !== this.tvdbPin)) return json(fixture('tvdb/error-401.json'), 401);
      return json({ status: 'success', data: { token: this.tvdbToken } });
    }
    if (call.headers.get('authorization') !== `Bearer ${this.tvdbToken}`) return json(fixture('tvdb/error-401.json'), 401);

    if (p === '/v4/search') {
      const q = call.url.searchParams;
      const data = (q.get('query') ?? '').toLowerCase().includes('fleabag')
        ? fixture('tvdb/search-fleabag.json')
        : { status: 'success', data: [], links: { prev: null, self: null, next: null, total_items: 0, page_size: 50 } };
      const year = q.get('year');
      if (year) data.data = data.data.filter((r: { year?: string }) => r.year === year);
      return json(data);
    }
    const episodes = /^\/v4\/series\/318226\/episodes\/default\/eng$/.exec(p);
    if (episodes) {
      const page = Number(call.url.searchParams.get('page') ?? 0);
      return page <= 1 ? json(fixture(`tvdb/series-318226-episodes-default-eng-page${page}.json`)) : json(fixture('tvdb/error-404.json'), 404);
    }
    const route = TVDB_ROUTES.find(([re]) => re.test(p));
    return route ? json(fixture(route[1])) : json(fixture('tvdb/error-404.json'), 404);
  }

  private async image(call: FakeCall): Promise<Response> {
    const ext = call.url.pathname.toLowerCase().endsWith('.png') ? 'png' : call.url.pathname.toLowerCase().match(/\.jpe?g$/) ? 'jpg' : null;
    if (!ext) return new Response('not found', { status: 404 });
    const body = await generatedImage(ext);
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: { 'content-type': ext === 'png' ? 'image/png' : 'image/jpeg', 'content-length': String(body.length) },
    });
  }
}

export const metadataOf = (t: TestContext): MetadataModuleService => t.app.services.metadata as MetadataModuleService;

/** Route all provider traffic of the app to a new FakeProviders and configure the requested credentials. */
export async function useFakeProviders(t: TestContext, opts: { tmdb?: boolean | 'v4'; tvdb?: boolean } = {}): Promise<FakeProviders> {
  const fake = new FakeProviders();
  metadataOf(t).setTransport({ fetch: fake.fetch, sleep: fake.sleep, baseDelayMs: 1 });
  if (opts.tmdb) await t.app.services.settings.set('metadata.tmdbApiKey', opts.tmdb === 'v4' ? TMDB_V4_TOKEN : TMDB_V3_KEY);
  if (opts.tvdb) await t.app.services.settings.set('metadata.tvdbApiKey', TVDB_KEY);
  return fake;
}

export async function createLibrary(t: TestContext, values: Partial<typeof libraries.$inferInsert> = {}) {
  const type = values.type ?? 'movies';
  const [lib] = await t.db
    .insert(libraries)
    .values({
      name: type === 'movies' ? 'Movies' : 'Shows',
      type,
      paths: [`/media/${type}`],
      metadataProvider: type === 'movies' ? 'tmdb' : 'tvdb',
      ...values,
    })
    .returning();
  return lib!;
}

/** A title as the scanner would create it from a file name. */
export async function createTitle(t: TestContext, values: Partial<typeof titles.$inferInsert> & { libraryId: string; title: string }) {
  const [row] = await t.db
    .insert(titles)
    .values({ type: 'movie', sortTitle: values.title, folderPath: `/media/${values.title}-${Math.random().toString(36).slice(2)}`, ...values })
    .returning();
  return row!;
}
