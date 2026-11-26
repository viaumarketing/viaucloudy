import { act, renderHook, waitFor } from '@testing-library/react';
import type { InfiniteData } from '@tanstack/react-query';
import type {
  HomeResponse,
  RowPage,
  SearchResponse,
  SeasonEpisodes,
  TitleCardPage,
  TitleDetail,
} from '@viaucloudy/contracts';
import { describe, expect, it, vi } from 'vitest';
import { apiError, deferred, FakeServer } from '../../test/fakeServer';
import {
  IDS,
  kidsProfile,
  makeCard,
  makeHome,
  makeMe,
  makeTitleDetail,
  makeTokens,
  showCard,
} from '../../test/fixtures';
import { setup } from '../../test/setup';
import { useSession } from '../session/hooks';
import {
  useAddToMyList,
  useBrowse,
  useHideFromContinueWatching,
  useHome,
  useMyList,
  useRateTitle,
  useRow,
  useSearch,
  useSeason,
  useSetInMyList,
  useTitle,
} from './catalog';
import { queryKeys } from './keys';

const P = IDS.adult;

async function signedIn(server = new FakeServer(), me = makeMe()) {
  const ctx = setup({ server, me });
  const view = renderHook(() => useSession(), { wrapper: ctx.wrapper });
  await waitFor(() => expect(view.result.current.status).toBe('signedIn'));
  return ctx;
}

const page = <T,>(items: T[], nextCursor: string | null = null) => ({ items, nextCursor });
const infinite = <T,>(...pages: T[]): InfiniteData<T, string | null> => ({
  pages,
  pageParams: pages.map((_, i) => (i === 0 ? null : `c${i}`)),
});

describe('My List (optimistic)', () => {
  function seed(queryClient: ReturnType<typeof setup>['queryClient']) {
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, IDS.movie), makeTitleDetail());
    queryClient.setQueryData(queryKeys.profile.home(P), makeHome());
    queryClient.setQueryData(
      queryKeys.profile.myList(P),
      infinite(page([showCard({ userState: { inMyList: true, rating: null, progress: null } })])),
    );
    queryClient.setQueryData(queryKeys.profile.search(P, 'lan'), {
      results: [makeCard()],
      people: [],
      suggestions: [],
    } satisfies SearchResponse);
    queryClient.setQueryData(
      queryKeys.profile.row(P, 'mylist'),
      infinite<RowPage>({ id: 'mylist', title: 'My List', kind: 'my_list', items: [], nextCursor: null }),
    );
  }

  it('adds everywhere at once and rolls everything back when the server fails', async () => {
    const put = deferred<unknown>();
    const server = new FakeServer().on('PUT', '/my-list/:id', () => put.promise);
    const { wrapper, queryClient } = await signedIn(server);
    seed(queryClient);
    const before = {
      detail: queryClient.getQueryData(queryKeys.profile.titleDetail(P, IDS.movie)),
      home: queryClient.getQueryData(queryKeys.profile.home(P)),
      myList: queryClient.getQueryData(queryKeys.profile.myList(P)),
      search: queryClient.getQueryData(queryKeys.profile.search(P, 'lan')),
    };

    const { result } = renderHook(() => useSetInMyList(), { wrapper });
    act(() => result.current.mutate({ titleId: IDS.movie, inMyList: true }));

    await waitFor(() =>
      expect(
        queryClient.getQueryData<TitleDetail>(queryKeys.profile.titleDetail(P, IDS.movie))?.userState
          .inMyList,
      ).toBe(true),
    );
    const home = queryClient.getQueryData<HomeResponse>(queryKeys.profile.home(P))!;
    expect(home.rows.find((r) => r.kind === 'my_list')!.items.map((i) => i.id)).toEqual([IDS.movie]);
    expect(home.rows.find((r) => r.id === 'trending')!.items[0]!.userState?.inMyList).toBe(true);
    // The continue-watching copy of the card is patched too, and keeps its row-specific fields.
    expect(home.rows[0]!.items[0]).toMatchObject({
      userState: { inMyList: true },
      continue: { positionMs: 60_000 },
    });
    const myList = queryClient.getQueryData<InfiniteData<TitleCardPage>>(queryKeys.profile.myList(P))!;
    expect(myList.pages[0]!.items.map((i) => i.id)).toEqual([IDS.movie, IDS.show]);
    // A trimmed card (no detail-only fields) is inserted.
    expect(myList.pages[0]!.items[0]).not.toHaveProperty('overview');
    expect(
      queryClient.getQueryData<SearchResponse>(queryKeys.profile.search(P, 'lan'))!.results[0]!.userState
        ?.inMyList,
    ).toBe(true);
    expect(
      queryClient.getQueryData<InfiniteData<RowPage>>(queryKeys.profile.row(P, 'mylist'))!.pages[0]!.items,
    ).toHaveLength(1);

    put.resolve(apiError(500, 'internal_error'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData(queryKeys.profile.titleDetail(P, IDS.movie))).toEqual(before.detail);
    expect(queryClient.getQueryData(queryKeys.profile.home(P))).toEqual(before.home);
    expect(queryClient.getQueryData(queryKeys.profile.myList(P))).toEqual(before.myList);
    expect(queryClient.getQueryData(queryKeys.profile.search(P, 'lan'))).toEqual(before.search);
  });

  it('removes and re-syncs the listings after success', async () => {
    const server = new FakeServer()
      .on('DELETE', '/my-list/:id', { ok: true })
      .on('GET', '/my-list', page([]))
      .on('GET', '/catalog/home', makeHome());
    const { wrapper, queryClient } = await signedIn(server);
    const { result } = renderHook(() => ({ list: useMyList(), mutation: useSetInMyList() }), { wrapper });
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    queryClient.setQueryData(
      queryKeys.profile.myList(P),
      infinite(page([showCard({ userState: { inMyList: true, rating: null, progress: null } })])),
    );

    await act(() => result.current.mutation.mutateAsync({ titleId: IDS.show, inMyList: false }));
    expect(server.callsTo('DELETE', `/my-list/${IDS.show}`)).toHaveLength(1);
    await waitFor(() => expect(server.callsTo('GET', '/my-list')).toHaveLength(2));
    expect(result.current.list.data?.pages[0]!.items).toEqual([]);
  });

  describe('overlapping toggles', () => {
    async function twoAdds() {
      const first = deferred<unknown>();
      const second = deferred<unknown>();
      const server = new FakeServer()
        .on('PUT', `/my-list/${IDS.movie}`, () => first.promise)
        .on('PUT', `/my-list/${IDS.show}`, () => second.promise)
        .on('GET', '/my-list', () => new Promise(() => undefined)); // the re-sync never answers
      const ctx = await signedIn(server);
      ctx.queryClient.setQueryData<SearchResponse>(queryKeys.profile.search(P, 'o'), {
        results: [makeCard(), showCard()],
        people: [],
        suggestions: [],
      });
      ctx.queryClient.setQueryData(queryKeys.profile.myList(P), infinite(page<unknown>([])));
      const { result } = renderHook(() => useSetInMyList(), { wrapper: ctx.wrapper });
      act(() => {
        result.current.mutate({ titleId: IDS.movie, inMyList: true });
        result.current.mutate({ titleId: IDS.show, inMyList: true });
      });
      const listed = () =>
        ctx.queryClient
          .getQueryData<InfiniteData<TitleCardPage>>(queryKeys.profile.myList(P))!
          .pages[0]!.items.map((i) => i.id);
      const flags = () =>
        ctx.queryClient
          .getQueryData<SearchResponse>(queryKeys.profile.search(P, 'o'))!
          .results.map((r) => r.userState?.inMyList);
      await waitFor(() => expect(listed()).toEqual([IDS.show, IDS.movie]));
      return { ...ctx, first, second, listed, flags };
    }

    it('a failure undoes only its own change, never a pending neighbour’s', async () => {
      const { first, second, listed, flags, queryClient } = await twoAdds();
      const invalidated = () => queryClient.getQueryState(queryKeys.profile.myList(P))?.isInvalidated;
      first.resolve(apiError(500, 'internal_error'));
      await waitFor(() => expect(listed()).toEqual([IDS.show]));
      expect(flags()).toEqual([false, true]);
      expect(invalidated()).toBe(false); // no re-sync while a toggle is still pending

      // Both failed (e.g. offline): exactly the original state, without the first title coming back.
      second.resolve(apiError(500, 'internal_error'));
      await waitFor(() => expect(listed()).toEqual([]));
      expect(flags()).toEqual([false, false]);
      // The listings are re-synced after the last toggle settled.
      await waitFor(() => expect(invalidated()).toBe(true));
    });

    it('a failure keeps a neighbour that already succeeded', async () => {
      const { first, second, listed, flags, server } = await twoAdds();
      first.resolve({ ok: true });
      await waitFor(() => expect(server.callsTo('PUT', `/my-list/${IDS.show}`)).toHaveLength(1));
      second.resolve(apiError(500, 'internal_error'));
      await waitFor(() => expect(listed()).toEqual([IDS.movie]));
      expect(flags()).toEqual([true, false]);
    });
  });

  it('a rollback after a profile switch does not recreate the old profile’s caches', async () => {
    const put = deferred<unknown>();
    const server = new FakeServer().on('PUT', '/my-list/:id', () => put.promise);
    const { wrapper, queryClient, session } = await signedIn(server);
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, IDS.movie), makeTitleDetail());
    const { result } = renderHook(() => useSetInMyList(), { wrapper });
    act(() => result.current.mutate({ titleId: IDS.movie, inMyList: true }));
    await waitFor(() => expect(server.callsTo('PUT', `/my-list/${IDS.movie}`)).toHaveLength(1));

    server.on('POST', '/auth/profile', makeTokens({ refreshToken: undefined, profileId: IDS.kids }));
    server.on('GET', '/auth/me', makeMe({ profile: kidsProfile() }));
    await act(() => session.selectProfile(IDS.kids));
    expect(queryClient.getQueryData(queryKeys.profile.titleDetail(P, IDS.movie))).toBeUndefined();
    put.resolve(apiError(500, 'internal_error'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryCache().find({ queryKey: queryKeys.profile.scope(P) })).toBeUndefined();
  });

  it('useAddToMyList: a stable mutate(titleId) that forwards per-call callbacks', async () => {
    const server = new FakeServer().on('PUT', '/my-list/:id', { ok: true });
    const { wrapper } = await signedIn(server);
    const { result, rerender } = renderHook(() => useAddToMyList(), { wrapper });
    const mutate = result.current.mutate;
    rerender();
    expect(result.current.mutate).toBe(mutate);
    const onSuccess = vi.fn();
    act(() => result.current.mutate(IDS.movie, { onSuccess }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(onSuccess.mock.calls[0]![1]).toEqual({ titleId: IDS.movie, inMyList: true });
  });

  it('runs rapid toggles in order', async () => {
    const order: string[] = [];
    const first = deferred<unknown>();
    const server = new FakeServer()
      .on('PUT', '/my-list/:id', async () => {
        order.push('put:start');
        await first.promise;
        order.push('put:end');
        return { ok: true };
      })
      .on('DELETE', '/my-list/:id', () => {
        order.push('delete');
        return { ok: true };
      });
    const { wrapper, queryClient } = await signedIn(server);
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, IDS.movie), makeTitleDetail());
    const { result } = renderHook(() => useSetInMyList(), { wrapper });
    act(() => {
      result.current.mutate({ titleId: IDS.movie, inMyList: true });
      result.current.mutate({ titleId: IDS.movie, inMyList: false });
    });
    await waitFor(() => expect(order).toEqual(['put:start']));
    first.resolve(undefined);
    await waitFor(() => expect(order).toEqual(['put:start', 'put:end', 'delete']));
    await waitFor(() =>
      expect(
        queryClient.getQueryData<TitleDetail>(queryKeys.profile.titleDetail(P, IDS.movie))?.userState
          .inMyList,
      ).toBe(false),
    );
  });
});

describe('ratings & continue watching (optimistic)', () => {
  it('rates at once and rolls back on error', async () => {
    const put = deferred<unknown>();
    const server = new FakeServer().on('PUT', '/titles/:id/rating', () => put.promise);
    const { wrapper, queryClient } = await signedIn(server);
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, IDS.movie), makeTitleDetail());
    const { result } = renderHook(() => useRateTitle(), { wrapper });

    act(() => result.current.mutate({ titleId: IDS.movie, rating: 'love' }));
    await waitFor(() =>
      expect(
        queryClient.getQueryData<TitleDetail>(queryKeys.profile.titleDetail(P, IDS.movie))?.userState.rating,
      ).toBe('love'),
    );
    expect(server.callsTo('PUT', `/titles/${IDS.movie}/rating`)[0]!.body).toEqual({ rating: 'love' });
    put.resolve(apiError(404, 'not_found'));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(
      queryClient.getQueryData<TitleDetail>(queryKeys.profile.titleDetail(P, IDS.movie))?.userState.rating,
    ).toBeNull();
  });

  it('hides a title from Continue Watching rows', async () => {
    const delete_ = deferred<unknown>();
    const server = new FakeServer()
      .on('DELETE', '/continue-watching/:id', () => delete_.promise)
      .on('GET', '/catalog/home', makeHome([showCard()]));
    const { wrapper, queryClient } = await signedIn(server);
    queryClient.setQueryData(queryKeys.profile.home(P), makeHome());
    queryClient.setQueryData(
      queryKeys.profile.row(P, 'continue'),
      infinite<RowPage>({
        id: 'continue',
        title: 'Continue Watching',
        kind: 'continue_watching',
        items: [makeCard(), showCard()],
        nextCursor: null,
      }),
    );
    const { result } = renderHook(() => useHideFromContinueWatching(), { wrapper });
    act(() => result.current.mutate(IDS.movie));
    await waitFor(() => expect(server.callsTo('DELETE', `/continue-watching/${IDS.movie}`)).toHaveLength(1));
    const home = queryClient.getQueryData<HomeResponse>(queryKeys.profile.home(P))!;
    expect(home.rows[0]!.items.map((i) => i.id)).toEqual([IDS.show]);
    // Other rows keep the title.
    expect(home.rows.find((r) => r.id === 'trending')!.items.map((i) => i.id)).toContain(IDS.movie);
    expect(
      queryClient
        .getQueryData<InfiniteData<RowPage>>(queryKeys.profile.row(P, 'continue'))!
        .pages[0]!.items.map((i) => i.id),
    ).toEqual([IDS.show]);
    delete_.resolve({ ok: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // Settling marks the home page for a re-sync (refetched when next observed).
    expect(queryClient.getQueryState(queryKeys.profile.home(P))?.isInvalidated).toBe(true);
  });
});

describe('catalog queries', () => {
  it('pages a row from the home seed', async () => {
    const server = new FakeServer().on('GET', '/catalog/rows/:id', (req) => ({
      id: 'trending',
      title: 'Trending Now',
      kind: 'standard',
      items: [makeCard({ id: IDS.other, title: 'Paper Comets' })],
      nextCursor: req.query.cursor === 'c1' ? null : 'c1',
    }));
    const { wrapper } = await signedIn(server);
    const seedRow = makeHome().rows[2]!;
    const { result } = renderHook(() => useRow('trending', { seed: seedRow }), { wrapper });
    expect(result.current.data?.pages[0]!.items).toHaveLength(2);
    expect(server.callsTo('GET', '/catalog/rows/trending')).toHaveLength(0);
    expect(result.current.hasNextPage).toBe(true);

    await act(() => result.current.fetchNextPage());
    expect(server.callsTo('GET', '/catalog/rows/trending')[0]!.query).toEqual({ cursor: 'c1' });
    await waitFor(() =>
      expect(result.current.data?.pages.flatMap((p) => p.items).map((i) => i.title)).toEqual([
        'Lanterns Over Larkspur',
        'The Quiet Orbit',
        'Paper Comets',
      ]),
    );
    expect(result.current.hasNextPage).toBe(false);
  });

  it('browses with filters in the key and the query string', async () => {
    const server = new FakeServer().on('GET', '/catalog/browse', (req) =>
      page([makeCard()], req.query.cursor ? null : 'next'),
    );
    const { wrapper, queryClient } = await signedIn(server);
    const { result } = renderHook(() => useBrowse({ type: 'movies', genre: 'drama', sort: 'year' }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(() => result.current.fetchNextPage());
    expect(server.callsTo('GET', '/catalog/browse').map((c) => c.query)).toEqual([
      { type: 'movies', genre: 'drama', sort: 'year' },
      { type: 'movies', genre: 'drama', sort: 'year', cursor: 'next' },
    ]);
    expect(
      queryClient
        .getQueryCache()
        .find({ queryKey: queryKeys.profile.browse(P, { type: 'movies', genre: 'drama', sort: 'year' }) }),
    ).toBeDefined();
  });

  it('debounces search while typing (the initial query runs at once)', async () => {
    const server = new FakeServer().on('GET', '/search', (req) => ({
      results: [],
      people: [],
      suggestions: [req.query.q ?? ''],
    }));
    const { wrapper } = await signedIn(server);
    const { result, rerender } = renderHook(({ q }) => useSearch(q, { debounceMs: 40 }), {
      wrapper,
      initialProps: { q: 'l' },
    });
    rerender({ q: 'la' });
    rerender({ q: 'lan ' });
    expect(result.current.isDebouncing).toBe(true);
    await waitFor(() => expect(result.current.data?.suggestions).toEqual(['lan']));
    expect(result.current.debouncedQuery).toBe('lan');
    expect(server.callsTo('GET', '/search').map((c) => c.query.q)).toEqual(['l', 'lan']);
  });

  it('never shows another profile’s results as placeholder data', async () => {
    const kidsSearch = deferred<unknown>();
    const server = new FakeServer().on('GET', '/search', {
      results: [makeCard()],
      people: [],
      suggestions: [],
    } satisfies SearchResponse);
    const { wrapper, session } = await signedIn(server);
    const { result } = renderHook(
      () => ({ view: useSession(), search: useSearch('lan', { debounceMs: 0 }) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.search.data?.results).toHaveLength(1));

    server.on('POST', '/auth/profile', makeTokens({ refreshToken: undefined, profileId: IDS.kids }));
    server.on('GET', '/auth/me', makeMe({ profile: kidsProfile() }));
    server.on('GET', '/search', () => kidsSearch.promise);
    await act(() => session.selectProfile(IDS.kids));
    await waitFor(() => expect(result.current.view.profileId).toBe(IDS.kids));
    expect(result.current.search.data).toBeUndefined();
    expect(result.current.search.isPlaceholderData).toBe(false);

    kidsSearch.resolve({ results: [], people: [], suggestions: ['kids'] });
    await waitFor(() => expect(result.current.search.data?.suggestions).toEqual(['kids']));
  });

  it('keeps the episode list while switching seasons, never across titles', async () => {
    const pending = deferred<unknown>();
    const season = (n: number): SeasonEpisodes => ({
      season: {
        id: IDS.ep1,
        seasonNumber: n,
        name: `Season ${n}`,
        episodeCount: 0,
        airDate: null,
        poster: null,
      },
      episodes: [],
    });
    const server = new FakeServer().on('GET', '/titles/:id/seasons/:n', (_req, params) =>
      params.n === '1' ? season(1) : pending.promise,
    );
    const { wrapper } = await signedIn(server);
    const { result, rerender } = renderHook(({ id, n }) => useSeason(id, n), {
      wrapper,
      initialProps: { id: IDS.show as string, n: 1 },
    });
    await waitFor(() => expect(result.current.data?.season.seasonNumber).toBe(1));
    rerender({ id: IDS.show, n: 2 });
    expect(result.current).toMatchObject({ isPlaceholderData: true, data: { season: { seasonNumber: 1 } } });
    rerender({ id: IDS.other, n: 2 });
    expect(result.current.data).toBeUndefined();
  });

  it('stays disabled without a profile or an active subscription', async () => {
    const server = new FakeServer().on('GET', '/catalog/home', makeHome());
    const inactive = makeMe({ entitlements: { ...makeMe().entitlements, active: false } });
    const { wrapper } = await signedIn(server, inactive);
    const { result } = renderHook(() => ({ home: useHome(), title: useTitle(IDS.movie) }), { wrapper });
    expect(result.current.home.fetchStatus).toBe('idle');
    expect(result.current.title.fetchStatus).toBe('idle');

    const noProfile = await signedIn(new FakeServer(), makeMe({ profile: null }));
    const other = renderHook(() => useHome(), { wrapper: noProfile.wrapper });
    expect(other.result.current.fetchStatus).toBe('idle');
    expect(server.callsTo('GET', '/catalog/home')).toHaveLength(0);
  });
});
