import type {
  ApplyMatchRequest,
  ImageFormat,
  MatchCandidate,
  MatchCandidatesQuery,
  MetadataStatusResponse,
  OkResponse,
  RefreshAllMetadataRequest,
  RefreshAllMetadataResponse,
  RefreshTitleRequest,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';
import { snapImageWidth } from './images';

/** Client for the `metadata` domain (see docs/API.md). Owned by the server `metadata` module. */
export class MetadataApi {
  constructor(protected readonly http: HttpClient) {}

  /**
   * Artwork URL for an image key (public, long-cached). `width` is snapped to the served widths; omit it to
   * get the original file. Returns null for a null/empty key.
   */
  imageUrl(key: string | null | undefined, width?: number, format?: ImageFormat): string | null {
    if (!key) return null;
    return this.http.url(`/images/${encodeURIComponent(key)}`, {
      w: width === undefined ? undefined : snapImageWidth(width),
      format,
    });
  }

  // ---- admin ----------------------------------------------------------------------------------------

  /** Tests the TMDB / TVDB credentials with live calls (admin). */
  status(): Promise<MetadataStatusResponse> {
    return this.http.request<MetadataStatusResponse>('GET', '/admin/metadata/status');
  }

  /** Provider search for the "Fix match" dialog (admin). Defaults to the title's name/year/provider. */
  matchCandidates(titleId: string, query: MatchCandidatesQuery = {}): Promise<MatchCandidate[]> {
    return this.http.request<MatchCandidate[]>('GET', `/admin/titles/${encodeURIComponent(titleId)}/match-candidates`, {
      query: { q: query.q, year: query.year, provider: query.provider },
    });
  }

  /** Pin a title to a provider id (locks it) and refresh its metadata (admin). */
  match(titleId: string, input: ApplyMatchRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', `/admin/titles/${encodeURIComponent(titleId)}/match`, { body: input });
  }

  /** Refresh one title now (admin). `force` overwrites locked fields. */
  refreshTitle(titleId: string, input: RefreshTitleRequest = {}): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', `/admin/titles/${encodeURIComponent(titleId)}/refresh`, { body: input });
  }

  /** Queue a refresh of every title (optionally one library) (admin). */
  refreshAll(input: RefreshAllMetadataRequest = {}): Promise<RefreshAllMetadataResponse> {
    return this.http.request<RefreshAllMetadataResponse>('POST', '/admin/metadata/refresh-all', { body: input });
  }
}
