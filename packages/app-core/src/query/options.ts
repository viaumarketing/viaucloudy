import type { InfiniteData, QueryKey, UseInfiniteQueryOptions, UseQueryOptions } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useSession } from '../session/hooks';

/** Extra options accepted by every query hook (`queryKey`, `queryFn` and `select` are fixed by the hook). */
export type QueryOptions<T> = Omit<
  UseQueryOptions<T, Error, T, QueryKey>,
  'queryKey' | 'queryFn' | 'enabled' | 'select'
> & {
  /** ANDed with the hook's own condition (signed in, profile selected, staff …). */
  enabled?: boolean;
};

export type Cursor = string | null;

/** Extra options accepted by every infinite (cursor-paginated) query hook. */
export type InfiniteQueryOptions<TPage> = Omit<
  UseInfiniteQueryOptions<TPage, Error, InfiniteData<TPage, Cursor>, QueryKey, Cursor>,
  'queryKey' | 'queryFn' | 'enabled' | 'select' | 'initialPageParam' | 'getNextPageParam'
> & { enabled?: boolean };

export const nextCursor = (page: { nextCursor: string | null }): Cursor => page.nextCursor ?? null;

/** Flattens the items of every loaded page. */
export const flattenPages = <T>(data: InfiniteData<{ items: T[] }, unknown> | undefined): T[] =>
  data ? data.pages.flatMap((page) => page.items) : [];

export interface Scope {
  enabled: boolean;
}

/** Account endpoints: signed in. */
export function useAccountScope(): Scope & { userId: string | null } {
  const { isSignedIn, user } = useSession();
  return { enabled: isSignedIn, userId: user?.id ?? null };
}

/**
 * Catalog endpoints: a selected profile with an active subscription (staff are always entitled). The profile
 * id is part of every key; '' while there is none (the query is disabled then).
 */
export function useProfileScope(): Scope & { profileId: string } {
  const { profileId, isEntitled } = useSession();
  return { enabled: !!profileId && isEntitled, profileId: profileId ?? '' };
}

/** Admin endpoints: owner or admin. */
export function useAdminScope(): Scope {
  const { isStaff } = useSession();
  return { enabled: isStaff };
}

export const isEnabled = (
  scope: Scope,
  options: { enabled?: boolean } | undefined,
  ...conditions: boolean[]
): boolean => scope.enabled && (options?.enabled ?? true) && conditions.every(Boolean);

const startsWith = (key: QueryKey, prefix: QueryKey): boolean =>
  prefix.length <= key.length && prefix.every((part, i) => key[i] === part);

/**
 * `keepPreviousData`, limited to a previous query whose key starts with `prefix`: changing a filter, a season or
 * the search term keeps the old results on screen while the new ones load, but switching profiles (or titles)
 * never shows the previous one's data — a kids profile must not glimpse an adult profile's results.
 */
export const keepPreviousWithin =
  (prefix: QueryKey) =>
  <T>(previousData: T | undefined, previousQuery: { queryKey: QueryKey } | undefined): T | undefined =>
    previousQuery && startsWith(previousQuery.queryKey, prefix) ? previousData : undefined;

/** `keepPreviousWithin(prefix)`, referentially stable while the prefix is the same. */
export function usePreviousDataWithin(prefix: QueryKey) {
  const hash = JSON.stringify(prefix);
  return useMemo(() => keepPreviousWithin(JSON.parse(hash) as QueryKey), [hash]);
}
