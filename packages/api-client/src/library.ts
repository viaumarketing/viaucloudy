import type {
  AssignMediaFileRequest,
  CreateLibraryRequest,
  FsBrowseResponse,
  Library,
  MediaFilePage,
  MediaFileStatusFilter,
  OkResponse,
  ScanStatus,
  UpdateLibraryRequest,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';

export interface MediaFileListOptions {
  /** Default `all`. */
  status?: MediaFileStatusFilter;
  libraryId?: string;
  /** Case-insensitive path substring. */
  q?: string;
  cursor?: string | null;
  limit?: number;
}

const enc = encodeURIComponent;

/**
 * Client for the `library` domain (see docs/API.md, section "library"). Admin only (role admin/owner):
 * media libraries, scans, the MEDIA_ROOTS folder picker and media-file matching.
 */
export class LibraryApi {
  constructor(protected readonly http: HttpClient) {}

  // ---- libraries ---------------------------------------------------------------------------------------

  /** Every library with counts and live scan status. */
  list(): Promise<Library[]> {
    return this.http.request<Library[]>('GET', '/admin/libraries');
  }

  get(id: string): Promise<Library> {
    return this.http.request<Library>('GET', `/admin/libraries/${enc(id)}`);
  }

  /** Paths must be folders inside MEDIA_ROOTS (pick them with `browse`). Queues the initial scan. */
  create(input: CreateLibraryRequest): Promise<Library> {
    return this.http.request<Library>('POST', '/admin/libraries', { body: input });
  }

  /** Partial update; changing `paths` queues a scan. The type of a library cannot change. */
  update(id: string, input: UpdateLibraryRequest): Promise<Library> {
    return this.http.request<Library>('PATCH', `/admin/libraries/${enc(id)}`, { body: input });
  }

  /** Removes the library and its titles from the catalog. Files on disk are never touched. */
  remove(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/libraries/${enc(id)}`);
  }

  // ---- scans -------------------------------------------------------------------------------------------

  /** Queue a scan; `full` re-probes every file. */
  scan(id: string, opts: { full?: boolean } = {}): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', `/admin/libraries/${enc(id)}/scan`, { body: { full: opts.full ?? false } });
  }

  /** Queue a scan of every enabled library. */
  scanAll(): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', '/admin/libraries/scan-all', { body: {} });
  }

  /** Live scan progress of every library (poll every few seconds while a scan runs). */
  scanStatus(): Promise<ScanStatus[]> {
    return this.http.request<ScanStatus[]>('GET', '/admin/libraries/scan-status');
  }

  // ---- folder picker -----------------------------------------------------------------------------------

  /** Folders below `path` (omit to list the MEDIA_ROOTS). */
  browse(path?: string | null): Promise<FsBrowseResponse> {
    return this.http.request<FsBrowseResponse>('GET', '/admin/fs/browse', { query: { path: path ?? undefined } });
  }

  // ---- media files -------------------------------------------------------------------------------------

  /** Page of media files sorted by path (e.g. `{ status: 'unmatched' }` for the "Fix unmatched" screen). */
  mediaFiles(opts: MediaFileListOptions = {}): Promise<MediaFilePage> {
    return this.http.request<MediaFilePage>('GET', '/admin/media-files', {
      query: { status: opts.status, libraryId: opts.libraryId, q: opts.q, cursor: opts.cursor ?? undefined, limit: opts.limit },
    });
  }

  /** Manually link a file to a movie, or to a show episode (`seasonNumber` + `episodeNumber`). */
  assignMediaFile(id: string, input: AssignMediaFileRequest): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', `/admin/media-files/${enc(id)}/assign`, { body: input });
  }

  /** Exclude a file from the catalog (kept across rescans; `assignMediaFile` brings it back). */
  ignoreMediaFile(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('POST', `/admin/media-files/${enc(id)}/ignore`, { body: {} });
  }
}
