import { HttpRequester, LruCache, ProviderAuthError, ProviderError, ProviderNotFoundError, sendJson, withQuery } from './http';
import type {
  TvdbArtwork,
  TvdbEnvelope,
  TvdbEpisode,
  TvdbEpisodesPage,
  TvdbSearchResult,
  TvdbSeriesExtended,
} from './tvdb-types';

export const TVDB_API_BASE = 'https://api4.thetvdb.com/v4';
/** TVDB bearer tokens are valid for one month; renew a bit earlier. */
const TOKEN_TTL_MS = 25 * 24 * 60 * 60_000;
/** Hard stop for runaway pagination (500 episodes per page → 50k episodes). */
const MAX_PAGES = 100;

type Query = Record<string, string | number | boolean | null | undefined>;

/**
 * TheTVDB v4 client. Logs in with the project API key (+ optional subscriber PIN), caches the bearer token
 * (~25 days) and logs in again once when a request comes back 401. Search results are cached in memory.
 */
export class TvdbClient {
  private token: { value: string; expires: number } | null = null;
  private loggingIn: Promise<string> | null = null;
  private readonly searchCache = new LruCache<unknown>(300, 60 * 60_000);

  constructor(
    private readonly apiKey: string,
    private readonly pin: string | null,
    private readonly http: HttpRequester,
  ) {}

  /** POST /login → bearer token (single-flight). `force` discards the cached token. */
  async login(force = false): Promise<string> {
    if (!force && this.token && this.token.expires > Date.now()) return this.token.value;
    if (force) this.token = null;
    this.loggingIn ??= this.doLogin().finally(() => {
      this.loggingIn = null;
    });
    return this.loggingIn;
  }

  private async doLogin(): Promise<string> {
    const body: Record<string, string> = { apikey: this.apiKey };
    if (this.pin) body.pin = this.pin;
    const { res, json } = await sendJson<TvdbEnvelope<{ token?: string }>>(this.http, 'tvdb', `${TVDB_API_BASE}/login`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const message = typeof json?.message === 'string' ? json.message : null;
    if (res.status === 401 || res.status === 403) {
      throw new ProviderAuthError('tvdb', `TVDB rejected the API key${this.pin ? '/PIN' : ''}: ${message ?? `HTTP ${res.status}`}`, res.status);
    }
    const token = json?.data?.token;
    if (!res.ok || typeof token !== 'string' || !token) {
      throw new ProviderError('tvdb', `TVDB login failed (${res.status}): ${message ?? 'no token'}`, res.status);
    }
    this.token = { value: token, expires: Date.now() + TOKEN_TTL_MS };
    return token;
  }

  /** Authenticated GET returning the envelope; re-logs in once on 401. */
  async get<T>(path: string, query: Query = {}): Promise<TvdbEnvelope<T>> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.login(attempt > 0);
      const { res, json, parseError } = await sendJson<TvdbEnvelope<T>>(this.http, 'tvdb', withQuery(`${TVDB_API_BASE}${path}`, query), {
        headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      });
      // Token expired or revoked server-side → log in again (once).
      if (res.status === 401 && attempt === 0) continue;
      if (res.ok) {
        if (parseError) throw new ProviderError('tvdb', 'TVDB returned an invalid response', res.status);
        return json ?? {};
      }
      const message = typeof json?.message === 'string' ? json.message : `HTTP ${res.status}`;
      if (res.status === 404) throw new ProviderNotFoundError('tvdb', `TVDB: ${message}`);
      if (res.status === 401 || res.status === 403) throw new ProviderAuthError('tvdb', `TVDB rejected the token: ${message}`, res.status);
      throw new ProviderError('tvdb', `TVDB request failed (${res.status}): ${message}`, res.status);
    }
  }

  /** Validates key/PIN with a fresh login. */
  async testCredentials(): Promise<void> {
    await this.login(true);
  }

  search(query: string, opts: { year?: number | null; type?: 'series' | 'movie'; language?: string } = {}): Promise<TvdbSearchResult[]> {
    const q = { query, type: opts.type ?? 'series', year: opts.year ?? undefined, language: opts.language };
    const key = JSON.stringify(q);
    const hit = this.searchCache.get(key) as TvdbSearchResult[] | undefined;
    if (hit) return Promise.resolve(hit);
    return this.get<TvdbSearchResult[]>('/search', q).then((res) => {
      const results = Array.isArray(res.data) ? res.data : [];
      this.searchCache.set(key, results);
      return results;
    });
  }

  /** Series + artworks, characters, seasons, remote ids, ratings and translations. */
  async seriesExtended(id: number): Promise<TvdbSeriesExtended> {
    const res = await this.get<TvdbSeriesExtended>(`/series/${id}/extended`, { meta: 'translations', short: false });
    if (!res.data) throw new ProviderNotFoundError('tvdb', `TVDB: series ${id} not found`);
    return res.data;
  }

  /**
   * Every episode in the default (aired) order, translated into `language` (TVDB 3-letter code). Follows
   * `links.next` page by page.
   */
  async seriesEpisodes(id: number, language: string | null): Promise<TvdbEpisode[]> {
    const path = language ? `/series/${id}/episodes/default/${language}` : `/series/${id}/episodes/default`;
    const out: TvdbEpisode[] = [];
    let page = 0;
    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await this.get<TvdbEpisodesPage>(path, { page });
      out.push(...(res.data?.episodes ?? []));
      const next = nextPage(res.links?.next);
      if (next === null || next <= page) break;
      page = next;
    }
    return out;
  }

  /** Artwork list for a series, optionally filtered by language (3-letter) and artwork type id. */
  async seriesArtworks(id: number, opts: { lang?: string; type?: number } = {}): Promise<TvdbArtwork[]> {
    const res = await this.get<{ artworks?: TvdbArtwork[] | null }>(`/series/${id}/artworks`, { lang: opts.lang, type: opts.type });
    return res.data?.artworks ?? [];
  }

  /** Resolve an IMDB / TMDB id to TVDB records ([] when TVDB knows no record with that remote id). */
  async searchRemoteId(remoteId: string): Promise<Array<{ series?: { id?: number } | null }>> {
    try {
      const res = await this.get<Array<{ series?: { id?: number } | null }>>(`/search/remoteid/${encodeURIComponent(remoteId)}`);
      return Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      if (err instanceof ProviderNotFoundError) return []; // TVDB answers unknown remote ids with 404
      throw err;
    }
  }
}

/** Extract `page` from a `links.next` URL (TVDB returns absolute URLs, sometimes just "?page=N"). */
export function nextPage(next: string | null | undefined): number | null {
  if (!next) return null;
  const m = /[?&]page=(\d+)/.exec(next);
  return m ? Number(m[1]) : null;
}
