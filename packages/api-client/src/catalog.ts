import type {
  BrowseSort,
  CatalogType,
  GenreList,
  HistoryPage,
  HomeResponse,
  NewAndPopularResponse,
  OkResponse,
  PersonDetail,
  RowPage,
  SearchResponse,
  SeasonEpisodes,
  TitleCardList,
  TitleCardPage,
  TitleDetail,
  TitleRating,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';

const enc = encodeURIComponent;

export interface PageOptions {
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

export interface BrowseOptions extends PageOptions {
  /** Default `all`. */
  type?: CatalogType;
  /** Genre slug (see `genres()`). */
  genre?: string;
  /** Default `added` (newest first). */
  sort?: BrowseSort;
}

/**
 * Client for the `catalog` domain (see docs/API.md, section "catalog"). Every call needs a selected profile
 * and an active subscription (`403 profile_required` / `403 subscription_required` otherwise); results are
 * filtered by the profile's maturity level and the plan's libraries.
 */
export class CatalogApi {
  constructor(protected readonly http: HttpClient) {}

  // ---- home & rows ---------------------------------------------------------------------------------------

  /** GET /catalog/home — billboard + rows (Continue Watching, Top 10, My List, New, genres ...). */
  home(type: CatalogType = 'all', opts: { signal?: AbortSignal } = {}): Promise<HomeResponse> {
    return this.http.request<HomeResponse>('GET', '/catalog/home', { query: { type }, signal: opts.signal });
  }

  /** GET /catalog/rows/{rowId} — next page of a home row (pass the row's `nextCursor`). */
  row(rowId: string, opts: PageOptions = {}): Promise<RowPage> {
    return this.http.request<RowPage>('GET', `/catalog/rows/${enc(rowId)}`, {
      query: { cursor: opts.cursor, limit: opts.limit },
      signal: opts.signal,
    });
  }

  /** GET /catalog/new-and-popular — New on the server, Coming this week, Top 10 movies / shows. */
  newAndPopular(opts: { signal?: AbortSignal } = {}): Promise<NewAndPopularResponse> {
    return this.http.request<NewAndPopularResponse>('GET', '/catalog/new-and-popular', { signal: opts.signal });
  }

  // ---- browse --------------------------------------------------------------------------------------------

  /** GET /catalog/browse — filterable, sortable grid with stable cursor pagination. */
  browse(opts: BrowseOptions = {}): Promise<TitleCardPage> {
    return this.http.request<TitleCardPage>('GET', '/catalog/browse', {
      query: { type: opts.type, genre: opts.genre, sort: opts.sort, cursor: opts.cursor, limit: opts.limit },
      signal: opts.signal,
    });
  }

  /** GET /catalog/genres — only genres that have titles this profile may watch. */
  genres(type: CatalogType = 'all', opts: { signal?: AbortSignal } = {}): Promise<GenreList> {
    return this.http.request<GenreList>('GET', '/catalog/genres', { query: { type }, signal: opts.signal });
  }

  // ---- titles --------------------------------------------------------------------------------------------

  /** GET /titles/{id} — details page (404 when the title is not visible to this profile). */
  title(id: string, opts: { signal?: AbortSignal } = {}): Promise<TitleDetail> {
    return this.http.request<TitleDetail>('GET', `/titles/${enc(id)}`, { signal: opts.signal });
  }

  /** GET /titles/{id}/seasons/{seasonNumber} — episodes with availability and the profile's progress. */
  season(id: string, seasonNumber: number, opts: { signal?: AbortSignal } = {}): Promise<SeasonEpisodes> {
    return this.http.request<SeasonEpisodes>('GET', `/titles/${enc(id)}/seasons/${enc(String(seasonNumber))}`, {
      signal: opts.signal,
    });
  }

  /** GET /titles/{id}/similar — "More like this". */
  similar(id: string, opts: { limit?: number; signal?: AbortSignal } = {}): Promise<TitleCardList> {
    return this.http.request<TitleCardList>('GET', `/titles/${enc(id)}/similar`, {
      query: { limit: opts.limit },
      signal: opts.signal,
    });
  }

  /** PUT /titles/{id}/rating — thumbs down / up / love; `null` clears the rating. */
  rate(id: string, rating: TitleRating | null): Promise<OkResponse> {
    return this.http.request<OkResponse>('PUT', `/titles/${enc(id)}/rating`, { body: { rating } });
  }

  // ---- search & people -----------------------------------------------------------------------------------

  /** GET /search — typo-tolerant title + people search; an empty query returns popular titles. */
  search(q: string, opts: { limit?: number; signal?: AbortSignal } = {}): Promise<SearchResponse> {
    return this.http.request<SearchResponse>('GET', '/search', { query: { q, limit: opts.limit }, signal: opts.signal });
  }

  /** GET /people/{id} — a cast/crew member and the titles (visible to this profile) they appear in. */
  person(id: string, opts: { signal?: AbortSignal } = {}): Promise<PersonDetail> {
    return this.http.request<PersonDetail>('GET', `/people/${enc(id)}`, { signal: opts.signal });
  }

  // ---- My List, Continue Watching, history ---------------------------------------------------------------

  /** GET /my-list — most recently added first. */
  myList(opts: PageOptions = {}): Promise<TitleCardPage> {
    return this.http.request<TitleCardPage>('GET', '/my-list', {
      query: { cursor: opts.cursor, limit: opts.limit },
      signal: opts.signal,
    });
  }

  /** PUT /my-list/{titleId} — idempotent. */
  addToMyList(titleId: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('PUT', `/my-list/${enc(titleId)}`);
  }

  /** DELETE /my-list/{titleId} — idempotent. */
  removeFromMyList(titleId: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/my-list/${enc(titleId)}`);
  }

  /** DELETE /continue-watching/{titleId} — "Remove from row"; playing the title again brings it back. */
  hideFromContinueWatching(titleId: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/continue-watching/${enc(titleId)}`);
  }

  /** GET /history — viewing activity of the current profile, newest first. */
  history(opts: PageOptions = {}): Promise<HistoryPage> {
    return this.http.request<HistoryPage>('GET', '/history', {
      query: { cursor: opts.cursor, limit: opts.limit },
      signal: opts.signal,
    });
  }
}
