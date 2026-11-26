import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type { MediaFileListOptions } from '../lib/apiTypes';
import type {
  ApplyMatchRequest,
  AssignMediaFileRequest,
  CreateLibraryRequest,
  FsBrowseResponse,
  Library,
  MatchCandidate,
  MatchCandidatesQuery,
  MediaFilePage,
  MetadataStatusResponse,
  RefreshAllMetadataRequest,
  RefreshTitleRequest,
  ScanStatus,
  UpdateLibraryRequest,
} from '@viaucloudy/contracts';
import { useEffect, useRef } from 'react';
import { useApi } from '../client/context';
import { invalidateCatalog, invalidateTitle } from './admin';
import { queryKeys } from './keys';
import {
  isEnabled,
  nextCursor,
  useAdminScope,
  usePreviousDataWithin,
  type Cursor,
  type InfiniteQueryOptions,
  type QueryOptions,
} from './options';

const SCAN_POLL_MS = 2_000;
const isScanning = (statuses: Array<ScanStatus | undefined> | undefined) =>
  !!statuses?.some((s) => !!s && s.state !== 'idle');

/** A finished scan changed titles, files, counts and what viewers see. */
const afterScanFinished = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.titlesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.mediaFilesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
    invalidateCatalog(queryClient),
  ]);

/** Scans run in the background, after their mutation settled: refresh their results once one finishes. */
function useRefreshAfterScan(scanning: boolean) {
  const queryClient = useQueryClient();
  const wasScanning = useRef(scanning);
  useEffect(() => {
    if (wasScanning.current && !scanning) void afterScanFinished(queryClient);
    wasScanning.current = scanning;
  }, [scanning, queryClient]);
}

// ---- libraries -----------------------------------------------------------------------------------------------

/**
 * GET /admin/libraries — with counts and scan status; polls while a scan is queued or running, then refreshes
 * the admin title / file lists, stats and the viewers' catalog.
 */
export function useLibraries(options?: QueryOptions<Library[]>) {
  const api = useApi();
  const scope = useAdminScope();
  const result = useQuery({
    refetchInterval: (query) => (isScanning(query.state.data?.map((l) => l.scan)) ? SCAN_POLL_MS : false),
    ...options,
    queryKey: queryKeys.admin.libraries(),
    queryFn: () => api.library.list(),
    enabled: isEnabled(scope, options),
  });
  useRefreshAfterScan(isScanning(result.data?.map((l) => l.scan)));
  return result;
}

export function useLibrary(libraryId: string | null | undefined, options?: QueryOptions<Library>) {
  const api = useApi();
  const scope = useAdminScope();
  const id = libraryId ?? '';
  const result = useQuery({
    refetchInterval: (query) => (isScanning([query.state.data?.scan]) ? SCAN_POLL_MS : false),
    ...options,
    queryKey: queryKeys.admin.library(id),
    queryFn: () => api.library.get(id),
    enabled: isEnabled(scope, options, id.length > 0),
  });
  useRefreshAfterScan(isScanning([result.data?.scan]));
  return result;
}

/** GET /admin/libraries/scan-status — polls every 2 s while any library scans. */
export function useScanStatus(options?: QueryOptions<ScanStatus[]>) {
  const api = useApi();
  const scope = useAdminScope();
  const result = useQuery({
    refetchInterval: (query) => (isScanning(query.state.data) ? SCAN_POLL_MS : false),
    ...options,
    queryKey: queryKeys.admin.scanStatus(),
    queryFn: () => api.library.scanStatus(),
    enabled: isEnabled(scope, options),
  });
  useRefreshAfterScan(isScanning(result.data));
  return result;
}

/** Library changes alter counts, scan state, dashboard stats and — enable/disable/delete — the catalog. */
const afterLibraryChange = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.librariesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.titlesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.mediaFilesAll() }),
    invalidateCatalog(queryClient),
  ]);

export function useCreateLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateLibraryRequest) => api.library.create(input),
    onSuccess: () => afterLibraryChange(queryClient),
  });
}

export function useUpdateLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateLibraryRequest }) => api.library.update(id, input),
    onSuccess: (library) => {
      queryClient.setQueryData(queryKeys.admin.library(library.id), library);
      return afterLibraryChange(queryClient);
    },
  });
}

export function useDeleteLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.library.remove(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.admin.library(id) });
      return afterLibraryChange(queryClient);
    },
  });
}

/** Scans run in the background: refresh the scan status (which then polls) and the library list. */
const afterScanQueued = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.scanStatus() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.librariesAll() }),
  ]);

export function useScanLibrary() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, full }: { id: string; full?: boolean }) => api.library.scan(id, { full }),
    onSuccess: () => afterScanQueued(queryClient),
  });
}

export function useScanAllLibraries() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.library.scanAll(),
    onSuccess: () => afterScanQueued(queryClient),
  });
}

// ---- folder picker & media files -------------------------------------------------------------------------------

/** GET /admin/fs/browse — folders below `path` (null/undefined = the MEDIA_ROOTS). */
export function useFolderBrowser(path: string | null | undefined, options?: QueryOptions<FsBrowseResponse>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    placeholderData: keepPreviousData,
    ...options,
    queryKey: queryKeys.admin.folder(path),
    queryFn: () => api.library.browse(path),
    enabled: isEnabled(scope, options),
  });
}

export type MediaFileFilters = Omit<MediaFileListOptions, 'cursor'>;

/** GET /admin/media-files — infinite, sorted by path (e.g. `{ status: 'unmatched' }`). */
export function useMediaFiles(filters: MediaFileFilters = {}, options?: InfiniteQueryOptions<MediaFilePage>) {
  const api = useApi();
  const scope = useAdminScope();
  return useInfiniteQuery({
    placeholderData: keepPreviousData,
    ...options,
    queryKey: queryKeys.admin.mediaFiles(filters),
    queryFn: ({ pageParam }) => api.library.mediaFiles({ ...filters, cursor: pageParam }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** Re-linking files changes file lists, library counts, titles and the catalog. */
const afterMediaFileChange = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.mediaFilesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.librariesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.titlesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
    invalidateCatalog(queryClient),
  ]);

export function useAssignMediaFile() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AssignMediaFileRequest }) =>
      api.library.assignMediaFile(id, input),
    onSuccess: () => afterMediaFileChange(queryClient),
  });
}

export function useIgnoreMediaFile() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.library.ignoreMediaFile(id),
    onSuccess: () => afterMediaFileChange(queryClient),
  });
}

// ---- metadata ----------------------------------------------------------------------------------------------

/** GET /admin/metadata/status — tests TMDB / TVDB credentials (live calls: cached for a minute). */
export function useMetadataStatus(options?: QueryOptions<MetadataStatusResponse>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    staleTime: 60_000,
    ...options,
    queryKey: queryKeys.admin.metadataStatus(),
    queryFn: () => api.metadata.status(),
    enabled: isEnabled(scope, options),
  });
}

/** GET /admin/titles/{id}/match-candidates — "Fix match" search. */
export function useMatchCandidates(
  titleId: string | null | undefined,
  query: MatchCandidatesQuery = {},
  options?: QueryOptions<MatchCandidate[]>,
) {
  const api = useApi();
  const scope = useAdminScope();
  const id = titleId ?? '';
  const placeholderData = usePreviousDataWithin(queryKeys.admin.matchCandidatesAll(id));
  return useQuery({
    retry: false,
    placeholderData,
    ...options,
    queryKey: queryKeys.admin.matchCandidates(id, query),
    queryFn: () => api.metadata.matchCandidates(id, query),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/** POST /admin/titles/{id}/match — pin to a provider id (locks the title) and refresh. */
export function useApplyMatch() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ titleId, input }: { titleId: string; input: ApplyMatchRequest }) =>
      api.metadata.match(titleId, input),
    onSuccess: (_data, { titleId }) =>
      Promise.all([
        invalidateTitle(queryClient, titleId),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
      ]),
  });
}

/** POST /admin/titles/{id}/refresh — synchronous refresh (`force` overwrites locked fields). */
export function useRefreshTitleMetadata() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ titleId, input }: { titleId: string; input?: RefreshTitleRequest }) =>
      api.metadata.refreshTitle(titleId, input),
    onSuccess: (_data, { titleId }) => invalidateTitle(queryClient, titleId),
  });
}

/** POST /admin/metadata/refresh-all — queues one job per title. */
export function useRefreshAllMetadata() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RefreshAllMetadataRequest = {}) => api.metadata.refreshAll(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.jobs() }),
  });
}
