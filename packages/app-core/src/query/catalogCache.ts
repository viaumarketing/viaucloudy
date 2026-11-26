import type { InfiniteData, Query, QueryClient, QueryKey } from '@tanstack/react-query';
import {
  TitleCard,
  type HomeResponse,
  type RowItem,
  type RowPage,
  type TitleCardPage,
  type TitleUserState,
} from '@viaucloudy/contracts';
import { queryKeys } from './keys';

type QueryFilter = { queryKey: QueryKey; predicate?: (query: Query) => boolean };

/**
 * Records the previous data of every query it changes so an optimistic update can be rolled back exactly
 * (untouched queries keep their data and timestamps). Queries removed from the cache meanwhile (sign-out,
 * profile switch) stay removed.
 */
export class CacheTransaction {
  private readonly previous = new Map<string, { query: Query; data: unknown }>();

  constructor(private readonly queryClient: QueryClient) {}

  update<T>(filter: QueryFilter, updater: (data: T) => T): void {
    for (const query of this.queryClient.getQueryCache().findAll(filter)) {
      const data = query.state.data as T | undefined;
      if (data === undefined) continue;
      const next = updater(data);
      if (next === data) continue;
      if (!this.previous.has(query.queryHash)) this.previous.set(query.queryHash, { query, data });
      this.queryClient.setQueryData(query.queryKey, next);
    }
  }

  rollback(): void {
    const cache = this.queryClient.getQueryCache();
    for (const [hash, { query, data }] of this.previous) {
      if (cache.get(hash) === query) this.queryClient.setQueryData(query.queryKey, data);
    }
    this.previous.clear();
  }
}

/** Matches row queries (`['vc','profile',pid,'row',rowId,…]`) whose id starts with `prefix` (`mylist`, `continue`). */
export const rowIdStartsWith =
  (prefix: string) =>
  (query: Query): boolean =>
    String(query.queryKey[4] ?? '').startsWith(prefix);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

type WithUserState = { id: string; userState: TitleUserState };

const isTitleWithState = (
  value: Record<string, unknown>,
  titleId: string,
): value is WithUserState & Record<string, unknown> => value.id === titleId && isPlainObject(value.userState);

/**
 * Deep-maps every object that represents `titleId` and carries a `userState` (cards in rows, grids, search,
 * the billboard, title details …). Structural sharing: unchanged branches keep their identity.
 */
export function mapTitleObjects(
  value: unknown,
  titleId: string,
  fn: (title: WithUserState) => WithUserState,
): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const next = mapTitleObjects(item, titleId, fn);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? mapped : value;
  }
  if (!isPlainObject(value)) return value;
  let result: Record<string, unknown> = value;
  for (const [key, child] of Object.entries(value)) {
    const next = mapTitleObjects(child, titleId, fn);
    if (next !== child) {
      if (result === value) result = { ...value };
      result[key] = next;
    }
  }
  return isTitleWithState(result, titleId) ? fn(result) : result;
}

/** Patches the per-profile state (`inMyList`, `rating`, `progress`) of a title wherever it is cached. */
export function patchTitleUserState(
  tx: CacheTransaction,
  profileId: string,
  titleId: string,
  patch: Partial<TitleUserState>,
) {
  tx.update<unknown>({ queryKey: queryKeys.profile.scope(profileId) }, (data) =>
    mapTitleObjects(data, titleId, (title) => {
      const userState = { ...title.userState, ...patch };
      const same = (Object.keys(patch) as Array<keyof TitleUserState>).every(
        (k) => title.userState[k] === userState[k],
      );
      return same ? title : { ...title, userState };
    }),
  );
}

/** A `TitleCard` for `titleId` from any cached response (details are trimmed to card fields), or null. */
export function findTitleCard(
  queryClient: QueryClient,
  profileId: string,
  titleId: string,
): TitleCard | null {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: queryKeys.profile.scope(profileId) })) {
    let found = null as TitleCard | null;
    mapTitleObjects(query.state.data, titleId, (title) => {
      const parsed = TitleCard.safeParse(title);
      if (!found && parsed.success) found = parsed.data;
      return title;
    });
    if (found) return found;
  }
  return null;
}

function withMembership(
  items: RowItem[],
  titleId: string,
  inMyList: boolean,
  card: TitleCard | null,
): RowItem[] {
  const present = items.some((item) => item.id === titleId);
  if (!inMyList) return present ? items.filter((item) => item.id !== titleId) : items;
  if (present || !card) return items;
  return [
    {
      ...card,
      userState: {
        inMyList: true,
        rating: card.userState?.rating ?? null,
        progress: card.userState?.progress ?? null,
      },
    },
    ...items,
  ];
}

/** Adds the title to (or removes it from) My List listings: the my-list grid, the home My List row and its "See all". */
export function setMyListMembership(
  tx: CacheTransaction,
  profileId: string,
  titleId: string,
  inMyList: boolean,
  card: TitleCard | null,
): void {
  tx.update<InfiniteData<TitleCardPage>>({ queryKey: queryKeys.profile.myListAll(profileId) }, (data) => {
    const pages = data.pages.map((page, index) => {
      const items = inMyList && index > 0 ? page.items : withMembership(page.items, titleId, inMyList, card);
      return items === page.items ? page : { ...page, items };
    });
    return pages.every((page, i) => page === data.pages[i]) ? data : { ...data, pages };
  });
  tx.update<HomeResponse>({ queryKey: queryKeys.profile.homeAll(profileId) }, (data) => {
    const rows = data.rows.map((row) => {
      if (row.kind !== 'my_list') return row;
      const items = withMembership(row.items, titleId, inMyList, card);
      return items === row.items ? row : { ...row, items };
    });
    return rows.every((row, i) => row === data.rows[i]) ? data : { ...data, rows };
  });
  tx.update<InfiniteData<RowPage>>(
    { queryKey: queryKeys.profile.rows(profileId), predicate: rowIdStartsWith('mylist') },
    (data) => {
      const pages = data.pages.map((page, index) => {
        const items =
          inMyList && index > 0 ? page.items : withMembership(page.items, titleId, inMyList, card);
        return items === page.items ? page : { ...page, items };
      });
      return pages.every((page, i) => page === data.pages[i]) ? data : { ...data, pages };
    },
  );
}

/** Removes a title from Continue Watching rows (home and "See all"). */
export function removeFromContinueWatching(tx: CacheTransaction, profileId: string, titleId: string): void {
  tx.update<HomeResponse>({ queryKey: queryKeys.profile.homeAll(profileId) }, (data) => {
    const rows = data.rows.map((row) =>
      row.kind === 'continue_watching' && row.items.some((i) => i.id === titleId)
        ? { ...row, items: row.items.filter((i) => i.id !== titleId) }
        : row,
    );
    return rows.every((row, i) => row === data.rows[i])
      ? data
      : { ...data, rows: rows.filter((r) => r.items.length > 0 || r.kind !== 'continue_watching') };
  });
  tx.update<InfiniteData<RowPage>>(
    { queryKey: queryKeys.profile.rows(profileId), predicate: rowIdStartsWith('continue') },
    (data) => {
      const pages = data.pages.map((page) =>
        page.items.some((i) => i.id === titleId)
          ? { ...page, items: page.items.filter((i) => i.id !== titleId) }
          : page,
      );
      return pages.every((page, i) => page === data.pages[i]) ? data : { ...data, pages };
    },
  );
}
