import { act, renderHook, waitFor } from '@testing-library/react';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import type { Profile } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { FakeServer, type FakeRequest } from '../../test/fakeServer';
import { IDS, makeMe, makePlan, makeProfile, makeSubscription, kidsProfile } from '../../test/fixtures';
import { setup } from '../../test/setup';
import { useSession } from '../session/hooks';
import * as hooks from '../index';
import { queryKeys } from './keys';

const ID = IDS.other;
const adminMe = () =>
  makeMe({
    user: { ...makeMe().user, role: 'admin' },
    entitlements: { ...makeMe().entitlements, isStaff: true },
  });

/** Signed-in admin with a profile; every unknown route answers an empty page. */
async function adminContext(server = new FakeServer()) {
  server.fallback(() => ({ items: [], nextCursor: null }));
  const ctx = setup({ server, me: adminMe() });
  const view = renderHook(() => useSession(), { wrapper: ctx.wrapper });
  await waitFor(() => expect(view.result.current.isStaff).toBe(true));
  return ctx;
}

const lastCall = (server: FakeServer): FakeRequest => {
  const call = server.calls.filter((c) => c.path !== '/auth/refresh' && c.path !== '/auth/me').at(-1);
  if (!call) throw new Error('no request');
  return call;
};

type QueryCase = [
  name: string,
  use: () => UseQueryResult<unknown> | { isSuccess: boolean },
  method: string,
  path: string,
  query?: Record<string, string>,
];

const queryCases: QueryCase[] = [
  ['useSystemInfo', () => hooks.useSystemInfo(), 'GET', '/system/info'],
  ['useLegalInfo', () => hooks.useLegalInfo(), 'GET', '/system/legal'],
  ['useHealth', () => hooks.useHealth(), 'GET', '/health'],
  ['usePlans', () => hooks.usePlans(), 'GET', '/plans'],
  ['useSubscription', () => hooks.useSubscription(), 'GET', '/billing/subscription'],
  ['useInvoices', () => hooks.useInvoices({ limit: 5 }), 'GET', '/billing/invoices', { limit: '5' }],
  ['useProfiles', () => hooks.useProfiles(), 'GET', '/profiles'],
  ['useAvatars', () => hooks.useAvatars(), 'GET', '/profiles/avatars'],
  ['useDevices', () => hooks.useDevices(), 'GET', '/devices'],
  ['useDeviceCodeInfo', () => hooks.useDeviceCodeInfo(' BCDF-GH23 '), 'GET', '/auth/device-code/BCDF-GH23'],
  ['useHome', () => hooks.useHome('movies'), 'GET', '/catalog/home', { type: 'movies' }],
  [
    'useRow',
    () => hooks.useRow('genre:drama', { limit: 10 }),
    'GET',
    '/catalog/rows/genre%3Adrama',
    { limit: '10' },
  ],
  ['useNewAndPopular', () => hooks.useNewAndPopular(), 'GET', '/catalog/new-and-popular'],
  ['useBrowse', () => hooks.useBrowse({ genre: 'comedy' }), 'GET', '/catalog/browse', { genre: 'comedy' }],
  ['useGenres', () => hooks.useGenres('shows'), 'GET', '/catalog/genres', { type: 'shows' }],
  ['useTitle', () => hooks.useTitle(ID), 'GET', `/titles/${ID}`],
  ['useSeason', () => hooks.useSeason(ID, 2), 'GET', `/titles/${ID}/seasons/2`],
  ['useSimilar', () => hooks.useSimilar(ID, { limit: 12 }), 'GET', `/titles/${ID}/similar`, { limit: '12' }],
  ['useSearch', () => hooks.useSearch('orbit', { debounceMs: 0 }), 'GET', '/search', { q: 'orbit' }],
  ['usePerson', () => hooks.usePerson(ID), 'GET', `/people/${ID}`],
  ['useMyList', () => hooks.useMyList(), 'GET', '/my-list'],
  ['useHistory', () => hooks.useHistory({ limit: 20 }), 'GET', '/history', { limit: '20' }],
  [
    'useNextEpisode',
    () => hooks.useNextEpisode(IDS.show, IDS.ep1),
    'GET',
    `/playback/next/${IDS.show}`,
    { episodeId: IDS.ep1 },
  ],
  ['useAdminStats', () => hooks.useAdminStats(), 'GET', '/admin/stats'],
  [
    'useAdminUsers',
    () => hooks.useAdminUsers({ q: 'rob', disabled: false }),
    'GET',
    '/admin/users',
    { q: 'rob', disabled: 'false' },
  ],
  ['useAdminUser', () => hooks.useAdminUser(ID), 'GET', `/admin/users/${ID}`],
  ['useAdminPlans', () => hooks.useAdminPlans(), 'GET', '/admin/plans'],
  [
    'useAdminTitles',
    () => hooks.useAdminTitles({ status: 'unmatched' }),
    'GET',
    '/admin/titles',
    { status: 'unmatched' },
  ],
  ['useAdminTitle', () => hooks.useAdminTitle(ID), 'GET', `/admin/titles/${ID}`],
  [
    'useAdminCollections',
    () => hooks.useAdminCollections('manual'),
    'GET',
    '/admin/collections',
    { kind: 'manual' },
  ],
  ['useAdminCollection', () => hooks.useAdminCollection(ID), 'GET', `/admin/collections/${ID}`],
  ['useAdminSettings', () => hooks.useAdminSettings(), 'GET', '/admin/settings'],
  ['useAdminSessions', () => hooks.useAdminSessions(), 'GET', '/admin/sessions'],
  [
    'useAdminAudit',
    () => hooks.useAdminAudit({ action: 'admin.user' }),
    'GET',
    '/admin/audit',
    { action: 'admin.user' },
  ],
  ['useAdminJobs', () => hooks.useAdminJobs(), 'GET', '/admin/jobs'],
  ['useLibraries', () => hooks.useLibraries(), 'GET', '/admin/libraries'],
  ['useLibrary', () => hooks.useLibrary(ID), 'GET', `/admin/libraries/${ID}`],
  ['useScanStatus', () => hooks.useScanStatus(), 'GET', '/admin/libraries/scan-status'],
  [
    'useFolderBrowser',
    () => hooks.useFolderBrowser('/media/movies'),
    'GET',
    '/admin/fs/browse',
    { path: '/media/movies' },
  ],
  [
    'useMediaFiles',
    () => hooks.useMediaFiles({ status: 'unmatched' }),
    'GET',
    '/admin/media-files',
    { status: 'unmatched' },
  ],
  ['useMetadataStatus', () => hooks.useMetadataStatus(), 'GET', '/admin/metadata/status'],
  [
    'useMatchCandidates',
    () => hooks.useMatchCandidates(ID, { q: 'Paper Comets', year: 2021 }),
    'GET',
    `/admin/titles/${ID}/match-candidates`,
    { q: 'Paper Comets', year: '2021' },
  ],
];

/** Bodies for routes whose hooks read the data shape (polling intervals). */
const arrayRoutes = ['/admin/libraries', '/admin/libraries/scan-status', '/admin/sessions'];

describe('every query hook hits its route', () => {
  it.each(queryCases)('%s', async (_name, use, method, path, query = {}) => {
    const server = new FakeServer();
    for (const route of arrayRoutes) server.on('GET', route, []);
    const { wrapper } = await adminContext(server);
    const { result } = renderHook(use, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const call = lastCall(server);
    expect([call.method, call.path, call.query]).toEqual([method, path, query]);
  });
});

type MutationCase = [
  name: string,
  use: () => UseMutationResult<unknown, Error, never>,
  vars: unknown,
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, string>,
];

const P = IDS.adult;
const mutationCases: MutationCase[] = [
  [
    'useForgotPassword',
    hooks.useForgotPassword as never,
    { email: 'a@b.test' },
    'POST',
    '/auth/password/forgot',
    { email: 'a@b.test' },
  ],
  [
    'useResetPassword',
    hooks.useResetPassword as never,
    { token: 't', password: 'new-password' },
    'POST',
    '/auth/password/reset',
  ],
  [
    'useChangePassword',
    hooks.useChangePassword as never,
    { currentPassword: 'a', newPassword: 'bbbbbbbb' },
    'POST',
    '/auth/password/change',
  ],
  [
    'useApproveDeviceCode',
    hooks.useApproveDeviceCode as never,
    { userCode: 'BCDF-GH23', approve: true },
    'POST',
    '/auth/device-code/approve',
  ],
  [
    'useCreateProfile',
    hooks.useCreateProfile as never,
    { name: 'Sky' },
    'POST',
    '/profiles',
    { name: 'Sky' },
  ],
  [
    'useSetProfilePin',
    hooks.useSetProfilePin as never,
    { id: ID, pin: '1234', password: 'pw' },
    'PUT',
    `/profiles/${ID}/pin`,
    { pin: '1234', password: 'pw' },
  ],
  ['useRevokeDevice', hooks.useRevokeDevice as never, ID, 'DELETE', `/devices/${ID}`],
  ['useSignOutAllDevices', hooks.useSignOutAllDevices as never, undefined, 'POST', '/devices/sign-out-all'],
  ['useCheckout', hooks.useCheckout as never, IDS.plan, 'POST', '/billing/checkout', { planId: IDS.plan }],
  ['useBillingPortal', hooks.useBillingPortal as never, undefined, 'POST', '/billing/portal'],
  ['useCancelSubscription', hooks.useCancelSubscription as never, undefined, 'POST', '/billing/cancel'],
  ['useResumeSubscription', hooks.useResumeSubscription as never, undefined, 'POST', '/billing/resume'],
  [
    'useAdminCreatePlan',
    hooks.useAdminCreatePlan as never,
    { slug: 'gold', name: 'Gold', priceCents: 1999 },
    'POST',
    '/admin/plans',
  ],
  [
    'useAdminUpdatePlan',
    hooks.useAdminUpdatePlan as never,
    { id: ID, input: { isActive: false } },
    'PATCH',
    `/admin/plans/${ID}`,
    { isActive: false },
  ],
  ['useAdminDeletePlan', hooks.useAdminDeletePlan as never, ID, 'DELETE', `/admin/plans/${ID}`],
  [
    'useAdminGrantSubscription',
    hooks.useAdminGrantSubscription as never,
    { userId: ID, planId: IDS.plan, force: true },
    'POST',
    `/admin/users/${ID}/subscription`,
    { planId: IDS.plan },
    { force: 'true' },
  ],
  [
    'useAdminRevokeSubscription',
    hooks.useAdminRevokeSubscription as never,
    ID,
    'DELETE',
    `/admin/users/${ID}/subscription`,
  ],
  [
    'useAdminCreateUser',
    hooks.useAdminCreateUser as never,
    { email: 'n@b.test', password: 'pppppppp' },
    'POST',
    '/admin/users',
  ],
  [
    'useAdminUpdateUser',
    hooks.useAdminUpdateUser as never,
    { id: ID, input: { disabled: true } },
    'PATCH',
    `/admin/users/${ID}`,
    { disabled: true },
  ],
  ['useAdminDeleteUser', hooks.useAdminDeleteUser as never, ID, 'DELETE', `/admin/users/${ID}`],
  [
    'useAdminUpdateEpisode',
    hooks.useAdminUpdateEpisode as never,
    { id: IDS.ep1, input: { introStartMs: 0, introEndMs: 60_000 } },
    'PATCH',
    `/admin/episodes/${IDS.ep1}`,
  ],
  [
    'useAdminCreateCollection',
    hooks.useAdminCreateCollection as never,
    { name: 'Rainy days' },
    'POST',
    '/admin/collections',
  ],
  [
    'useAdminUpdateCollection',
    hooks.useAdminUpdateCollection as never,
    { id: ID, input: { showOnHome: true } },
    'PATCH',
    `/admin/collections/${ID}`,
  ],
  [
    'useAdminDeleteCollection',
    hooks.useAdminDeleteCollection as never,
    ID,
    'DELETE',
    `/admin/collections/${ID}`,
  ],
  ['useAdminStopSession', hooks.useAdminStopSession as never, ID, 'DELETE', `/admin/sessions/${ID}`],
  [
    'useCreateLibrary',
    hooks.useCreateLibrary as never,
    { name: 'Films', type: 'movies', paths: ['/media/films'] },
    'POST',
    '/admin/libraries',
  ],
  [
    'useUpdateLibrary',
    hooks.useUpdateLibrary as never,
    { id: ID, input: { isEnabled: false } },
    'PATCH',
    `/admin/libraries/${ID}`,
  ],
  ['useDeleteLibrary', hooks.useDeleteLibrary as never, ID, 'DELETE', `/admin/libraries/${ID}`],
  [
    'useScanLibrary',
    hooks.useScanLibrary as never,
    { id: ID, full: true },
    'POST',
    `/admin/libraries/${ID}/scan`,
    { full: true },
  ],
  ['useScanAllLibraries', hooks.useScanAllLibraries as never, undefined, 'POST', '/admin/libraries/scan-all'],
  [
    'useAssignMediaFile',
    hooks.useAssignMediaFile as never,
    { id: ID, input: { titleId: IDS.show, seasonNumber: 1, episodeNumber: 2 } },
    'POST',
    `/admin/media-files/${ID}/assign`,
  ],
  ['useIgnoreMediaFile', hooks.useIgnoreMediaFile as never, ID, 'POST', `/admin/media-files/${ID}/ignore`],
  [
    'useApplyMatch',
    hooks.useApplyMatch as never,
    { titleId: ID, input: { provider: 'tmdb', providerId: 42 } },
    'POST',
    `/admin/titles/${ID}/match`,
  ],
  [
    'useRefreshTitleMetadata',
    hooks.useRefreshTitleMetadata as never,
    { titleId: ID, input: { force: true } },
    'POST',
    `/admin/titles/${ID}/refresh`,
    { force: true },
  ],
  [
    'useRefreshAllMetadata',
    hooks.useRefreshAllMetadata as never,
    undefined,
    'POST',
    '/admin/metadata/refresh-all',
    {},
  ],
  [
    'useSyncOfflineProgress',
    hooks.useSyncOfflineProgress as never,
    [{ titleId: IDS.movie, positionMs: 1, durationMs: 2, watchedAt: '2026-11-25T10:00:00.000Z' }],
    'PUT',
    '/playback/progress',
  ],
];

describe('every mutation hook hits its route', () => {
  it.each(mutationCases)('%s', async (_name, use, vars, method, path, body, query = {}) => {
    const { server, wrapper } = await adminContext();
    server.on('PATCH', '/admin/episodes/:id', { id: IDS.ep1, titleId: IDS.show });
    const { result } = renderHook(use, { wrapper });
    await act(() => result.current.mutateAsync(vars as never));
    const call = server.calls.find((c) => c.method === method && c.path === path);
    expect(call, `${method} ${path}`).toBeDefined();
    if (body !== undefined) expect(call!.body).toEqual(body);
    expect(call!.query).toEqual(query);
  });
});

describe('invalidation rules', () => {
  it('a plan change stores the subscription and refreshes me, invoices and the catalog', async () => {
    const summary = makeSubscription({
      plan: makePlan({ id: IDS.premium, name: 'Premium', maxQuality: '2160p' }),
    });
    const server = new FakeServer().on('POST', '/billing/change-plan', summary);
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.account.invoices(), []);
    queryClient.setQueryData(queryKeys.profile.home(P), { billboard: null, rows: [] });
    const meCalls = server.callsTo('GET', '/auth/me').length;

    const { result } = renderHook(() => hooks.useChangePlan(), { wrapper });
    await act(() => result.current.mutateAsync(IDS.premium));
    expect(server.callsTo('POST', '/billing/change-plan')[0]!.body).toEqual({ planId: IDS.premium });
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls + 1);
    expect(queryClient.getQueryData(queryKeys.account.subscription())).toEqual(summary);
    expect(queryClient.getQueryState(queryKeys.account.invoices())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.profile.home(P))?.isInvalidated).toBe(true);
  });

  it('editing the active profile reloads me; maturity changes invalidate its catalog only', async () => {
    const updated: Profile = makeProfile({ maturityLevel: 13 });
    const server = new FakeServer().on('PATCH', '/profiles/:id', (req, { id }) =>
      id === P ? updated : kidsProfile(),
    );
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.account.profiles(), [makeProfile(), kidsProfile()]);
    queryClient.setQueryData(queryKeys.profile.home(P), { billboard: null, rows: [] });
    queryClient.setQueryData(queryKeys.profile.home(IDS.kids), { billboard: null, rows: [] });
    const { result } = renderHook(() => hooks.useUpdateProfile(), { wrapper });

    const meCalls = server.callsTo('GET', '/auth/me').length;
    await act(() => result.current.mutateAsync({ id: IDS.kids, input: { language: 'fr' } }));
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls);
    expect(queryClient.getQueryState(queryKeys.profile.home(IDS.kids))?.isInvalidated).toBe(false);

    await act(() => result.current.mutateAsync({ id: P, input: { maturityLevel: 13 } }));
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls + 1);
    expect(queryClient.getQueryState(queryKeys.profile.home(P))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.profile.home(IDS.kids))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData<Profile[]>(queryKeys.account.profiles())![0]!.maturityLevel).toBe(13);
  });

  it('deleting a profile drops it from the list and its caches', async () => {
    const server = new FakeServer()
      .on('DELETE', '/profiles/:id', { ok: true })
      .on('GET', '/profiles', [makeProfile()]);
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.account.profiles(), [makeProfile(), kidsProfile()]);
    queryClient.setQueryData(queryKeys.profile.home(IDS.kids), { billboard: null, rows: [] });
    const { result } = renderHook(() => hooks.useDeleteProfile(), { wrapper });
    const refreshes = server.callsTo('POST', '/auth/refresh').length;
    await act(() => result.current.mutateAsync(IDS.kids));
    expect(queryClient.getQueryData<Profile[]>(queryKeys.account.profiles())!.map((p) => p.id)).toEqual([P]);
    expect(queryClient.getQueryData(queryKeys.profile.home(IDS.kids))).toBeUndefined();
    // Another profile than the selected one: the access token stays.
    expect(server.callsTo('POST', '/auth/refresh').length).toBe(refreshes);
  });

  it('deleting the selected profile replaces the access token that names it, then re-reads the session', async () => {
    const server = new FakeServer()
      .on('DELETE', '/profiles/:id', { ok: true })
      .on('GET', '/profiles', [kidsProfile()]);
    const { wrapper, session } = await adminContext(server);
    const refreshes = server.callsTo('POST', '/auth/refresh').length;
    const meCalls = server.callsTo('GET', '/auth/me').length;
    const { result } = renderHook(() => hooks.useDeleteProfile(), { wrapper });
    await act(() => result.current.mutateAsync(P));
    // The server refuses a token naming a deleted profile on account and admin routes (403 restricted_profile).
    expect(server.callsTo('POST', '/auth/refresh').length).toBe(refreshes + 1);
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls + 1);
    const refresh = server.callsTo('POST', '/auth/refresh').at(-1)!;
    const me = server.callsTo('GET', '/auth/me').at(-1)!;
    expect(server.calls.indexOf(refresh)).toBeLessThan(server.calls.indexOf(me));
    expect(session.getSnapshot().status).toBe('signedIn');
  });

  it('a PIN change updates hasPin in the list', async () => {
    const server = new FakeServer().on('PUT', '/profiles/:id/pin', { ok: true });
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.account.profiles(), [makeProfile(), kidsProfile()]);
    const { result } = renderHook(() => hooks.useSetProfilePin(), { wrapper });
    await act(() => result.current.mutateAsync({ id: IDS.kids, pin: '4321', password: 'pw' }));
    expect(
      queryClient.getQueryData<Profile[]>(queryKeys.account.profiles())!.find((p) => p.id === IDS.kids)!
        .hasPin,
    ).toBe(true);
  });

  it('account edits patch me without another request', async () => {
    const server = new FakeServer().on('PATCH', '/auth/account', {
      ...makeMe().user,
      displayName: 'Robin K.',
    });
    const { wrapper, session } = await adminContext(server);
    const meCalls = server.callsTo('GET', '/auth/me').length;
    const { result } = renderHook(() => hooks.useUpdateAccount(), { wrapper });
    await act(() => result.current.mutateAsync({ displayName: 'Robin K.' }));
    expect(hooks.deriveSession(session.getSnapshot()).user?.displayName).toBe('Robin K.');
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls);
  });

  it('admin title edits store the detail and invalidate the viewers’ catalog', async () => {
    const detail = { id: ID, title: 'Paper Comets (Director’s Cut)' };
    const server = new FakeServer().on('PATCH', '/admin/titles/:id', detail);
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, ID), { id: ID });
    const { result } = renderHook(() => hooks.useAdminUpdateTitle(), { wrapper });
    await act(() => result.current.mutateAsync({ id: ID, input: { title: detail.title } }));
    expect(queryClient.getQueryData(queryKeys.admin.title(ID))).toEqual(detail);
    expect(queryClient.getQueryState(queryKeys.profile.titleDetail(P, ID))?.isInvalidated).toBe(true);
  });

  it('admin season schedules patch the season, store the title detail and invalidate the catalog', async () => {
    const detail = { id: ID, title: 'Paper Comets' };
    const server = new FakeServer().on('PATCH', '/admin/seasons/:id', detail);
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.profile.titleDetail(P, ID), { id: ID });
    const { result } = renderHook(() => hooks.useAdminUpdateSeason(), { wrapper });
    const availableFrom = '2026-12-12T15:00:00.000Z';
    await act(() => result.current.mutateAsync({ id: 'season-2', input: { availableFrom } }));
    const calls = server.callsTo('PATCH', '/admin/seasons/season-2');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ availableFrom });
    expect(queryClient.getQueryData(queryKeys.admin.title(ID))).toEqual(detail);
    expect(queryClient.getQueryState(queryKeys.profile.titleDetail(P, ID))?.isInvalidated).toBe(true);
  });

  it('settings changes refresh the public system info', async () => {
    const server = new FakeServer().on('PATCH', '/admin/settings', {
      values: { 'server.name': 'Cloud Nine' },
      envOverridden: [],
      secretsSet: [],
      fields: [],
    });
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.public.systemInfo(), { name: 'Old' });
    const { result } = renderHook(() => hooks.useAdminUpdateSettings(), { wrapper });
    await act(() => result.current.mutateAsync({ 'server.name': 'Cloud Nine' }));
    expect(queryClient.getQueryState(queryKeys.public.systemInfo())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(queryKeys.admin.settings())).toMatchObject({
      values: { 'server.name': 'Cloud Nine' },
    });
  });

  it('granting yourself a subscription refreshes your own entitlements', async () => {
    const server = new FakeServer().on('POST', '/admin/users/:id/subscription', makeSubscription());
    const { wrapper } = await adminContext(server);
    const meCalls = server.callsTo('GET', '/auth/me').length;
    const { result } = renderHook(() => hooks.useAdminGrantSubscription(), { wrapper });
    await act(() => result.current.mutateAsync({ userId: IDS.otherUser, planId: IDS.plan }));
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls);
    await act(() => result.current.mutateAsync({ userId: IDS.user, planId: IDS.plan }));
    expect(server.callsTo('GET', '/auth/me').length).toBe(meCalls + 1);
  });

  it('a library scan that finishes refreshes the admin lists, stats and the viewers’ catalog', async () => {
    const status = (state: 'scanning' | 'idle') => [
      { libraryId: ID, state, progress: null, currentPath: null, startedAt: null, lastSummary: null },
    ];
    const server = new FakeServer()
      .once('GET', '/admin/libraries/scan-status', status('scanning'))
      .on('GET', '/admin/libraries/scan-status', status('idle'));
    const { wrapper, queryClient } = await adminContext(server);
    queryClient.setQueryData(queryKeys.admin.titles(), { pages: [], pageParams: [] });
    queryClient.setQueryData(queryKeys.profile.home(P), { billboard: null, rows: [] });
    // The poll is driven by hand here (refetchInterval would be 2 s).
    const { result } = renderHook(() => hooks.useScanStatus({ refetchInterval: false }), { wrapper });
    await waitFor(() => expect(result.current.data?.[0]?.state).toBe('scanning'));
    expect(queryClient.getQueryState(queryKeys.admin.titles())?.isInvalidated).toBe(false);
    await act(() => result.current.refetch());
    await waitFor(() => expect(result.current.data?.[0]?.state).toBe('idle'));
    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.admin.titles())?.isInvalidated).toBe(true),
    );
    expect(queryClient.getQueryState(queryKeys.profile.home(P))?.isInvalidated).toBe(true);
  });

  it('admin hooks stay disabled for viewers', async () => {
    const server = new FakeServer();
    const ctx = setup({ server, me: makeMe() });
    const { result } = renderHook(
      () => ({ session: useSession(), stats: hooks.useAdminStats(), libraries: hooks.useLibraries() }),
      { wrapper: ctx.wrapper },
    );
    await waitFor(() => expect(result.current.session.isSignedIn).toBe(true));
    expect(result.current.stats.fetchStatus).toBe('idle');
    expect(server.calls.some((c) => c.path.startsWith('/admin'))).toBe(false);
  });
});

describe('query keys', () => {
  it('scopes catalog keys by profile and normalises filters', () => {
    expect(queryKeys.profile.home(P, 'movies')).toEqual(['vc', 'profile', P, 'home', 'movies']);
    expect(queryKeys.profile.season(P, ID, 1).slice(0, 5)).toEqual(queryKeys.profile.title(P, ID));
    expect(queryKeys.profile.browse(P, { genre: undefined })).toEqual(
      queryKeys.profile.browse(P, { type: 'all', sort: 'added' }),
    );
    expect(queryKeys.profile.search(P, '  orbit ')).toEqual(['vc', 'profile', P, 'search', 'orbit', {}]);
    expect(queryKeys.account.deviceCode('bcdf-gh23')).toEqual(['vc', 'account', 'device-code', 'BCDF-GH23']);
    expect(queryKeys.admin.library(ID).slice(0, 3)).toEqual(queryKeys.admin.librariesAll());
  });
});
