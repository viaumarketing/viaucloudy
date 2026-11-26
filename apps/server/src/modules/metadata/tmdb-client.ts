import type { TitleType } from '@viaucloudy/contracts';
import { HttpRequester, LruCache, ProviderAuthError, ProviderError, ProviderNotFoundError, sendJson, withQuery } from './http';
import { baseLanguage } from './locale';
import type {
  TmdbCollectionDetails,
  TmdbExternalIds,
  TmdbFindResult,
  TmdbGenre,
  TmdbMovieDetails,
  TmdbMovieSearchResult,
  TmdbPaged,
  TmdbSeasonDetails,
  TmdbTvDetails,
  TmdbTvSearchResult,
} from './tmdb-types';

export const TMDB_API_BASE = 'https://api.themoviedb.org/3';
export const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/original';
/** Small renditions for admin previews (match candidates). */
export const TMDB_PREVIEW_BASE = 'https://image.tmdb.org/t/p/w342';

type Query = Record<string, string | number | boolean | null | undefined>;

/**
 * TMDB v3 client. Accepts either a v3 API key (32 hex chars → `api_key` query param) or a v4 read-access token
 * (a JWT starting with "eyJ" → `Authorization: Bearer`). Requests share the provider's HttpRequester
 * (concurrency limit + retry/backoff); search results and genre lists are cached in memory.
 */
export class TmdbClient {
  private readonly bearer: boolean;
  private readonly searchCache = new LruCache<unknown>(300, 60 * 60_000);
  private readonly listCache = new LruCache<unknown>(50, 24 * 60 * 60_000);

  constructor(
    private readonly credential: string,
    private readonly http: HttpRequester,
  ) {
    this.bearer = credential.startsWith('eyJ');
  }

  /**
   * Low-level GET returning parsed JSON; maps 401/404/other errors, network failures and non-JSON bodies to typed
   * ProviderErrors (messages never contain the credential).
   */
  async get<T>(path: string, query: Query = {}): Promise<T> {
    const q = this.bearer ? query : { ...query, api_key: this.credential };
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.bearer) headers.authorization = `Bearer ${this.credential}`;
    const { res, json, parseError } = await sendJson<T>(this.http, 'tmdb', withQuery(`${TMDB_API_BASE}${path}`, q), { headers });
    if (res.ok) {
      if (parseError || json === undefined) throw new ProviderError('tmdb', 'TMDB returned an invalid response', res.status);
      return json;
    }
    const body = json as { status_message?: unknown } | undefined;
    const message = typeof body?.status_message === 'string' ? body.status_message : `HTTP ${res.status}`;
    if (res.status === 404) throw new ProviderNotFoundError('tmdb', `TMDB: ${message}`);
    if (res.status === 401 || res.status === 403) throw new ProviderAuthError('tmdb', `TMDB rejected the credentials: ${message}`, res.status);
    throw new ProviderError('tmdb', `TMDB request failed (${res.status}): ${message}`, res.status);
  }

  private async cached<T>(cache: LruCache<unknown>, key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key) as T | undefined;
    if (hit !== undefined) return hit;
    const value = await load();
    cache.set(key, value);
    return value;
  }

  /** Validates the credentials (GET /authentication works for both key styles). */
  async testCredentials(): Promise<void> {
    await this.get('/authentication');
  }

  searchMovie(query: string, opts: { year?: number | null; language?: string } = {}): Promise<TmdbMovieSearchResult[]> {
    const q = { query, year: opts.year ?? undefined, language: opts.language, include_adult: false, page: 1 };
    return this.cached(this.searchCache, `movie:${JSON.stringify(q)}`, async () => {
      const res = await this.get<TmdbPaged<TmdbMovieSearchResult>>('/search/movie', q);
      return res.results ?? [];
    });
  }

  searchTv(query: string, opts: { year?: number | null; language?: string } = {}): Promise<TmdbTvSearchResult[]> {
    const q = { query, first_air_date_year: opts.year ?? undefined, language: opts.language, include_adult: false, page: 1 };
    return this.cached(this.searchCache, `tv:${JSON.stringify(q)}`, async () => {
      const res = await this.get<TmdbPaged<TmdbTvSearchResult>>('/search/tv', q);
      return res.results ?? [];
    });
  }

  /** Movie details with credits, videos, certifications, artwork and external ids in one request. */
  movie(id: number, language: string): Promise<TmdbMovieDetails> {
    return this.get<TmdbMovieDetails>(`/movie/${id}`, {
      language,
      append_to_response: 'credits,videos,release_dates,images,external_ids',
      include_image_language: imageLanguages(language),
      include_video_language: imageLanguages(language),
    });
  }

  /** Show details with credits, aggregate credits, videos, ratings, artwork and external ids. */
  tv(id: number, language: string): Promise<TmdbTvDetails> {
    return this.get<TmdbTvDetails>(`/tv/${id}`, {
      language,
      append_to_response: 'credits,aggregate_credits,videos,content_ratings,images,external_ids',
      include_image_language: imageLanguages(language),
      include_video_language: imageLanguages(language),
    });
  }

  season(tvId: number, seasonNumber: number, language: string): Promise<TmdbSeasonDetails> {
    return this.get<TmdbSeasonDetails>(`/tv/${tvId}/season/${seasonNumber}`, { language });
  }

  externalIds(type: TitleType, id: number): Promise<TmdbExternalIds> {
    return this.get<TmdbExternalIds>(`/${type === 'movie' ? 'movie' : 'tv'}/${id}/external_ids`);
  }

  /** Look up TMDB entries by an IMDB id (movies + shows) or a TVDB id (shows). */
  find(externalId: string | number, source: 'imdb_id' | 'tvdb_id'): Promise<TmdbFindResult> {
    return this.cached(this.searchCache, `find:${source}:${externalId}`, () =>
      this.get<TmdbFindResult>(`/find/${encodeURIComponent(String(externalId))}`, { external_source: source }),
    );
  }

  collection(id: number, language: string): Promise<TmdbCollectionDetails> {
    return this.cached(this.listCache, `collection:${id}:${language}`, () =>
      this.get<TmdbCollectionDetails>(`/collection/${id}`, { language }),
    );
  }

  /** Official genre list (used to derive language-independent genre slugs from genre ids). */
  genres(type: TitleType, language = 'en'): Promise<TmdbGenre[]> {
    const kind = type === 'movie' ? 'movie' : 'tv';
    return this.cached(this.listCache, `genres:${kind}:${language}`, async () => {
      const res = await this.get<{ genres?: TmdbGenre[] }>(`/genre/${kind}/list`, { language });
      return res.genres ?? [];
    });
  }
}

/** `include_image_language` / `include_video_language`: library language, English, then language-less. */
export function imageLanguages(language: string): string {
  const base = baseLanguage(language);
  return base === 'en' ? 'en,null' : `${base},en,null`;
}

export const tmdbImageUrl = (path: string): string => `${TMDB_IMAGE_BASE}${path}`;
