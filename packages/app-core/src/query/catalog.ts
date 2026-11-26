import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { BrowseOptions } from '../lib/apiTypes';
import type {
  CatalogType,
  GenreList,
  HistoryPage,
  HomeResponse,
  NewAndPopularResponse,
  OkResponse,
  PersonDetail,
  Row,
  RowPage,
  SearchResponse,
  SeasonEpisodes,
  TitleCardList,
  TitleCardPage,
  TitleDetail,
  TitleRating,
} from '@viaucloudy/contracts';
import { useCallback } from 'react';
import { useApi, useSessionStore } from '../client/context';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import {
  CacheTransaction,
  findTitleCard,
  patchTitleUserState,
  removeFromContinueWatching,
  rowIdStartsWith,
  setMyListMembership,
} from './catalogCache';
import { queryKeys } from './keys';
import {
  isEnabled,
  nextCursor,
  usePreviousDataWithin,
  useProfileScope,
  type Cursor,
  type InfiniteQueryOptions,
  type QueryOptions,
} from './options';

// Every hook here is profile-scoped: enabled once a profile is selected and the account is entitled, keyed by
// the active profile id.

// ---- home, rows, new & popular ------------------------------------------------------------------------------

/** GET /catalog/home — billboard + rows. */
export function useHome(type: CatalogType = 'all', options?: QueryOptions<HomeResponse>) {
  const api = useApi();
  const scope = useProfileScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.home(scope.profileId, type),
    queryFn: ({ signal }) => api.catalog.home(type, { signal }),
    enabled: isEnabled(scope, options),
  });
}

const SEED_STALE_MS = 60_000;

const rowToPage = (row: Row): RowPage => ({
  id: row.id,
  title: row.title,
  kind: row.kind,
  items: row.items,
  nextCursor: row.nextCursor,
});

/**
 * GET /catalog/rows/{rowId} — a whole row page by page ("See all", or a row scrolling past its first items).
 * Pass the home `Row` as `seed` to start from the items already shown and continue at its `nextCursor`.
 */
export function useRow(
  rowId: string | null | undefined,
  opts: { seed?: Row; limit?: number } = {},
  options?: InfiniteQueryOptions<RowPage>,
) {
  const api = useApi();
  const scope = useProfileScope();
  const id = rowId ?? '';
  const seed = opts.seed && opts.seed.id === id ? opts.seed : undefined;
  return useInfiniteQuery({
    // The seed was just fetched with the home page: do not refetch it on mount.
    ...(seed ? { staleTime: SEED_STALE_MS } : {}),
    ...options,
    queryKey: queryKeys.profile.row(scope.profileId, id, opts.limit),
    queryFn: ({ pageParam, signal }) => api.catalog.row(id, { cursor: pageParam, limit: opts.limit, signal }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    initialData: seed ? { pages: [rowToPage(seed)], pageParams: [null] } : undefined,
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/** GET /catalog/new-and-popular */
export function useNewAndPopular(options?: QueryOptions<NewAndPopularResponse>) {
  const api = useApi();
  const scope = useProfileScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.newAndPopular(scope.profileId),
    queryFn: ({ signal }) => api.catalog.newAndPopular({ signal }),
    enabled: isEnabled(scope, options),
  });
}

// ---- browse & genres ----------------------------------------------------------------------------------------

export type BrowseFilters = Omit<BrowseOptions, 'cursor' | 'signal'>;

/** GET /catalog/browse — infinite grid (filters: type, genre slug, sort). */
export function useBrowse(filters: BrowseFilters = {}, options?: InfiniteQueryOptions<TitleCardPage>) {
  const api = useApi();
  const scope = useProfileScope();
  const placeholderData = usePreviousDataWithin(queryKeys.profile.browseAll(scope.profileId));
  return useInfiniteQuery({
    placeholderData,
    ...options,
    queryKey: queryKeys.profile.browse(scope.profileId, filters),
    queryFn: ({ pageParam, signal }) => api.catalog.browse({ ...filters, cursor: pageParam, signal }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** GET /catalog/genres — genres that have titles this profile may watch. */
export function useGenres(type: CatalogType = 'all', options?: QueryOptions<GenreList>) {
  const api = useApi();
  const scope = useProfileScope();
  return useQuery({
    staleTime: 5 * 60_000,
    ...options,
    queryKey: queryKeys.profile.genres(scope.profileId, type),
    queryFn: ({ signal }) => api.catalog.genres(type, { signal }),
    enabled: isEnabled(scope, options),
  });
}

// ---- titles ------------------------------------------------------------------------------------------------

/** GET /titles/{id} — details page (404 when not visible to this profile). */
export function useTitle(titleId: string | null | undefined, options?: QueryOptions<TitleDetail>) {
  const api = useApi();
  const scope = useProfileScope();
  const id = titleId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.titleDetail(scope.profileId, id),
    queryFn: ({ signal }) => api.catalog.title(id, { signal }),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/** Warm the details cache (card hover / focus on TV) so opening the title is instant. */
export function usePrefetchTitle() {
  const api = useApi();
  const queryClient = useQueryClient();
  const scope = useProfileScope();
  return useCallback(
    (titleId: string) => {
      if (!scope.enabled) return;
      void queryClient.prefetchQuery({
        queryKey: queryKeys.profile.titleDetail(scope.profileId, titleId),
        queryFn: ({ signal }) => api.catalog.title(titleId, { signal }),
        staleTime: 60_000,
      });
    },
    [api, queryClient, scope.enabled, scope.profileId],
  );
}

/** GET /titles/{id}/seasons/{n} — episodes with availability and progress. */
export function useSeason(
  titleId: string | null | undefined,
  seasonNumber: number | null | undefined,
  options?: QueryOptions<SeasonEpisodes>,
) {
  const api = useApi();
  const scope = useProfileScope();
  const id = titleId ?? '';
  const season = seasonNumber ?? -1;
  // Switching seasons keeps the episode list on screen; another title never shows this one's episodes.
  const placeholderData = usePreviousDataWithin(queryKeys.profile.seasons(scope.profileId, id));
  return useQuery({
    placeholderData,
    ...options,
    queryKey: queryKeys.profile.season(scope.profileId, id, season),
    queryFn: ({ signal }) => api.catalog.season(id, season, { signal }),
    enabled: isEnabled(scope, options, id.length > 0, season >= 0),
  });
}

/** GET /titles/{id}/similar — "More like this". */
export function useSimilar(
  titleId: string | null | undefined,
  opts: { limit?: number } = {},
  options?: QueryOptions<TitleCardList>,
) {
  const api = useApi();
  const scope = useProfileScope();
  const id = titleId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.similar(scope.profileId, id, opts.limit),
    queryFn: ({ signal }) => api.catalog.similar(id, { limit: opts.limit, signal }),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

// ---- search & people ---------------------------------------------------------------------------------------

export interface SearchOptions {
  /** Default 250 ms. */
  debounceMs?: number;
  limit?: number;
}

/**
 * GET /search, debounced while typing. Previous results stay visible until the new ones arrive; an empty query
 * returns popular titles. `debouncedQuery` is the query the results belong to.
 */
export function useSearch(query: string, opts: SearchOptions = {}, options?: QueryOptions<SearchResponse>) {
  const api = useApi();
  const scope = useProfileScope();
  const debouncedQuery = useDebouncedValue(query.trim(), opts.debounceMs ?? 250);
  const placeholderData = usePreviousDataWithin(queryKeys.profile.searchAll(scope.profileId));
  const result = useQuery({
    placeholderData,
    ...options,
    queryKey: queryKeys.profile.search(scope.profileId, debouncedQuery, opts.limit),
    queryFn: ({ signal }) => api.catalog.search(debouncedQuery, { limit: opts.limit, signal }),
    enabled: isEnabled(scope, options),
  });
  return { ...result, debouncedQuery, isDebouncing: debouncedQuery !== query.trim() };
}

/** GET /people/{id} */
export function usePerson(personId: string | null | undefined, options?: QueryOptions<PersonDetail>) {
  const api = useApi();
  const scope = useProfileScope();
  const id = personId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.profile.person(scope.profileId, id),
    queryFn: ({ signal }) => api.catalog.person(id, { signal }),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

// ---- My List, history ----------------------------------------------------------------------------------------

/** GET /my-list — infinite, most recently added first. */
export function useMyList(opts: { limit?: number } = {}, options?: InfiniteQueryOptions<TitleCardPage>) {
  const api = useApi();
  const scope = useProfileScope();
  return useInfiniteQuery({
    ...options,
    queryKey: queryKeys.profile.myList(scope.profileId, opts.limit),
    queryFn: ({ pageParam, signal }) => api.catalog.myList({ cursor: pageParam, limit: opts.limit, signal }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** GET /history — viewing activity, infinite. */
export function useHistory(opts: { limit?: number } = {}, options?: InfiniteQueryOptions<HistoryPage>) {
  const api = useApi();
  const scope = useProfileScope();
  return useInfiniteQuery({
    ...options,
    queryKey: queryKeys.profile.history(scope.profileId, opts.limit),
    queryFn: ({ pageParam, signal }) => api.catalog.history({ cursor: pageParam, limit: opts.limit, signal }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

// ---- optimistic mutations ------------------------------------------------------------------------------------

interface OptimisticContext {
  tx: CacheTransaction;
  profileId: string;
}

/** Rolls back unless the profile changed meanwhile (its caches are gone then). */
function useRollback() {
  const session = useSessionStore();
  return (context: OptimisticContext | undefined) => {
    const state = session.getSnapshot();
    if (context && state.status === 'signedIn' && state.me.profile?.id === context.profileId)
      context.tx.rollback();
  };
}

export interface MyListVariables {
  titleId: string;
  inMyList: boolean;
}

/**
 * PUT/DELETE /my-list/{titleId}, optimistic: the title's `userState.inMyList` flips everywhere it is cached
 * (details, rows, grids, search) and it joins/leaves the My List listings at once; errors roll back. My List
 * changes run one at a time, so rapid toggles settle in order.
 */
export function useSetInMyList() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { profileId } = useProfileScope();
  const rollback = useRollback();
  return useMutation<OkResponse, Error, MyListVariables, OptimisticContext>({
    mutationFn: ({ titleId, inMyList }) =>
      inMyList ? api.catalog.addToMyList(titleId) : api.catalog.removeFromMyList(titleId),
    scope: { id: 'viaucloudy:my-list' },
    onMutate: async ({ titleId, inMyList }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.profile.myListAll(profileId) }),
        queryClient.cancelQueries({ queryKey: queryKeys.profile.homeAll(profileId) }),
        queryClient.cancelQueries({
          queryKey: queryKeys.profile.rows(profileId),
          predicate: rowIdStartsWith('mylist'),
        }),
        queryClient.cancelQueries({ queryKey: queryKeys.profile.titleDetail(profileId, titleId) }),
      ]);
      const tx = new CacheTransaction(queryClient);
      const card = inMyList ? findTitleCard(queryClient, profileId, titleId) : null;
      patchTitleUserState(tx, profileId, titleId, { inMyList });
      setMyListMembership(tx, profileId, titleId, inMyList, card);
      return { tx, profileId };
    },
    onError: (_err, _vars, context) => rollback(context),
    onSettled: (_data, _err, _vars, context) => {
      const pid = context?.profileId ?? profileId;
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.profile.myListAll(pid) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.profile.homeAll(pid) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.profile.rows(pid),
          predicate: rowIdStartsWith('mylist'),
        }),
      ]);
    },
  });
}

/** `mutate(titleId)` — add to My List (optimistic). */
export function useAddToMyList() {
  const mutation = useSetInMyList();
  return {
    ...mutation,
    mutate: (titleId: string) => mutation.mutate({ titleId, inMyList: true }),
    mutateAsync: (titleId: string) => mutation.mutateAsync({ titleId, inMyList: true }),
  };
}

/** `mutate(titleId)` — remove from My List (optimistic). */
export function useRemoveFromMyList() {
  const mutation = useSetInMyList();
  return {
    ...mutation,
    mutate: (titleId: string) => mutation.mutate({ titleId, inMyList: false }),
    mutateAsync: (titleId: string) => mutation.mutateAsync({ titleId, inMyList: false }),
  };
}

export interface RateTitleVariables {
  titleId: string;
  /** `null` clears the rating. */
  rating: TitleRating | null;
}

/** PUT /titles/{id}/rating — optimistic thumbs down / up / love; errors roll back. */
export function useRateTitle() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { profileId } = useProfileScope();
  const rollback = useRollback();
  return useMutation<OkResponse, Error, RateTitleVariables, OptimisticContext>({
    mutationFn: ({ titleId, rating }) => api.catalog.rate(titleId, rating),
    scope: { id: 'viaucloudy:rating' },
    onMutate: async ({ titleId, rating }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.profile.titleDetail(profileId, titleId) });
      const tx = new CacheTransaction(queryClient);
      patchTitleUserState(tx, profileId, titleId, { rating });
      return { tx, profileId };
    },
    onError: (_err, _vars, context) => rollback(context),
  });
}

/** DELETE /continue-watching/{titleId} — "Remove from row", optimistic. */
export function useHideFromContinueWatching() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { profileId } = useProfileScope();
  const rollback = useRollback();
  return useMutation<OkResponse, Error, string, OptimisticContext>({
    mutationFn: (titleId) => api.catalog.hideFromContinueWatching(titleId),
    onMutate: async (titleId) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.profile.homeAll(profileId) }),
        queryClient.cancelQueries({
          queryKey: queryKeys.profile.rows(profileId),
          predicate: rowIdStartsWith('continue'),
        }),
      ]);
      const tx = new CacheTransaction(queryClient);
      removeFromContinueWatching(tx, profileId, titleId);
      return { tx, profileId };
    },
    onError: (_err, _vars, context) => rollback(context),
    onSettled: (_data, _err, _vars, context) => {
      const pid = context?.profileId ?? profileId;
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.profile.homeAll(pid) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.profile.rows(pid),
          predicate: rowIdStartsWith('continue'),
        }),
      ]);
    },
  });
}
