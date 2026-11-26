import { act, renderHook, waitFor } from '@testing-library/react';
import type { InfiniteData } from '@tanstack/react-query';
import type { SearchResponse, TitleCardPage } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { apiError, deferred, FakeServer } from '../test/fakeServer';
import { IDS, kidsProfile, makeCard, makeMe, makeTokens, showCard } from '../test/fixtures';
import { setup } from '../test/setup';
import { useSession } from './session/hooks';
import { createMemoryTokenStorage } from './session/tokenStorage';
import { useSearch, useSetInMyList } from './query/catalog';
import { queryKeys } from './query/keys';

describe('repro', () => {
  it('S1: sign-in right after sign-out keeps the new tokens', async () => {
    const storage = createMemoryTokenStorage({ accessToken: 'a', refreshToken: 'r' });
    const logout = deferred<unknown>();
    const server = new FakeServer()
      .on('GET', '/auth/me', makeMe())
      .on('POST', '/auth/logout', () => logout.promise)
      .on('POST', '/auth/login', makeTokens({ accessToken: 'new', refreshToken: 'new-r' }));
    const { session, api } = setup({ server, storage, cookie: false, bootstrap: false });
    await session.bootstrap();
    const out = session.signOut();
    const signingIn = session.signIn({ email: 'a@b.test', password: 'x' });
    await new Promise((r) => setTimeout(r, 10));
    logout.resolve({ ok: true });
    await out;
    await signingIn;
    expect(session.getSnapshot().status).toBe('signedIn');
    expect(await api.http.tokens.get()).toEqual({ accessToken: 'new', refreshToken: 'new-r' });
  });

  it('Q1: search placeholder never shows another profile’s results', async () => {
    const kidsSearch = deferred<unknown>();
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('GET', '/auth/me', makeMe())
      .on('GET', '/search', { results: [makeCard()], people: [], suggestions: [] } satisfies SearchResponse);
    const { wrapper, session } = setup({ server });
    const { result } = renderHook(() => ({ s: useSession(), q: useSearch('lan', { debounceMs: 0 }) }), { wrapper });
    await waitFor(() => expect(result.current.q.data?.results).toHaveLength(1));
    server.on('POST', '/auth/profile', makeTokens({ refreshToken: undefined, profileId: IDS.kids }));
    server.on('GET', '/auth/me', makeMe({ profile: kidsProfile() }));
    server.on('GET', '/search', () => kidsSearch.promise);
    await act(() => session.selectProfile(IDS.kids));
    await waitFor(() => expect(result.current.s.profileId).toBe(IDS.kids));
    expect(result.current.q.data).toBeUndefined();
  });

  it('Q2: a failed My List add never resurrects or drops a neighbour’s optimistic change', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const server = new FakeServer()
      .on('POST', '/auth/refresh', makeTokens({ refreshToken: undefined }))
      .on('GET', '/auth/me', makeMe())
      .on('PUT', `/my-list/${IDS.movie}`, () => first.promise)
      .on('PUT', `/my-list/${IDS.show}`, () => second.promise)
      .on('GET', '/my-list', () => new Promise(() => undefined));
    const { wrapper, queryClient } = setup({ server });
    const { result } = renderHook(() => ({ s: useSession(), m: useSetInMyList() }), { wrapper });
    await waitFor(() => expect(result.current.s.status).toBe('signedIn'));
    const P = IDS.adult;
    queryClient.setQueryData(queryKeys.profile.search(P, 'x'), {
      results: [makeCard(), showCard()],
      people: [],
      suggestions: [],
    } satisfies SearchResponse);
    queryClient.setQueryData<InfiniteData<TitleCardPage>>(queryKeys.profile.myList(P), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [null],
    });
    act(() => {
      result.current.m.mutate({ titleId: IDS.movie, inMyList: true });
      result.current.m.mutate({ titleId: IDS.show, inMyList: true });
    });
    const ids = () =>
      queryClient.getQueryData<InfiniteData<TitleCardPage>>(queryKeys.profile.myList(P))!.pages[0]!.items.map((i) => i.id);
    await waitFor(() => expect(ids()).toEqual([IDS.show, IDS.movie]));
    first.resolve(apiError(500, 'internal_error'));
    await waitFor(() => expect(ids()).toEqual([IDS.show]));
    second.resolve(apiError(500, 'internal_error'));
    await waitFor(() => expect(ids()).toEqual([]));
  });
});
