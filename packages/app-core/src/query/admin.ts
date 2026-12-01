import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type { AdminAuditListOptions, AdminTitleListOptions, AdminUserListOptions } from '../lib/apiTypes';
import type {
  AdminActiveSession,
  AdminAuditPage,
  AdminCollection,
  AdminCollectionDetail,
  AdminCollectionKind,
  AdminCreateCollectionInput,
  AdminCreateUserInput,
  AdminJobQueue,
  AdminSettings,
  AdminStats,
  AdminTitleDetail,
  AdminTitlePage,
  AdminUpdateCollectionRequest,
  AdminUpdateEpisodeRequest,
  AdminUpdateSeasonRequest,
  AdminUpdateTitleRequest,
  AdminUpdateUserRequest,
  AdminUserDetail,
  AdminUserPage,
} from '@viaucloudy/contracts';
import { useApi, useSessionStore } from '../client/context';
import { queryKeys } from './keys';
import {
  isEnabled,
  nextCursor,
  useAdminScope,
  type Cursor,
  type InfiniteQueryOptions,
  type QueryOptions,
} from './options';

/** Admin edits to titles, collections and libraries change what viewers see: refetch every profile's catalog. */
export const invalidateCatalog = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: queryKeys.profile.all });

// ---- dashboard ---------------------------------------------------------------------------------------------

export function useAdminStats(options?: QueryOptions<AdminStats>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.stats(),
    queryFn: () => api.admin.stats(),
    enabled: isEnabled(scope, options),
  });
}

// ---- users -------------------------------------------------------------------------------------------------

export type AdminUserFilters = Omit<AdminUserListOptions, 'cursor'>;

/** GET /admin/users — infinite, newest first (`pages[0].total` = matching users). */
export function useAdminUsers(filters: AdminUserFilters = {}, options?: InfiniteQueryOptions<AdminUserPage>) {
  const api = useApi();
  const scope = useAdminScope();
  return useInfiniteQuery({
    placeholderData: keepPreviousData,
    ...options,
    queryKey: queryKeys.admin.users(filters),
    queryFn: ({ pageParam }) => api.admin.listUsers({ ...filters, cursor: pageParam }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** GET /admin/users/{id} — profiles, devices, subscription history, activity, live streams. */
export function useAdminUser(userId: string | null | undefined, options?: QueryOptions<AdminUserDetail>) {
  const api = useApi();
  const scope = useAdminScope();
  const id = userId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.user(id),
    queryFn: () => api.admin.getUser(id),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

const invalidateUsers = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.usersAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
  ]);

export function useAdminCreateUser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminCreateUserInput) => api.admin.createUser(input),
    onSuccess: () => invalidateUsers(queryClient),
  });
}

/** PATCH /admin/users/{id} — editing yourself (display name) also reloads `me`. */
export function useAdminUpdateUser() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminUpdateUserRequest }) =>
      api.admin.updateUser(id, input),
    onSuccess: async (_user, { id }) => {
      const state = session.getSnapshot();
      await Promise.all([
        invalidateUsers(queryClient),
        state.status === 'signedIn' && state.me.user.id === id ? session.refreshMe() : undefined,
      ]);
    },
  });
}

export function useAdminDeleteUser() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.deleteUser(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.admin.user(id) });
      return Promise.all([
        invalidateUsers(queryClient),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.sessions() }),
      ]);
    },
  });
}

// ---- titles & episodes ---------------------------------------------------------------------------------------

export type AdminTitleFilters = Omit<AdminTitleListOptions, 'cursor'>;

/** GET /admin/titles — infinite (filters: q, type, library, metadata status, hidden, sort). */
export function useAdminTitles(
  filters: AdminTitleFilters = {},
  options?: InfiniteQueryOptions<AdminTitlePage>,
) {
  const api = useApi();
  const scope = useAdminScope();
  return useInfiniteQuery({
    placeholderData: keepPreviousData,
    ...options,
    queryKey: queryKeys.admin.titles(filters),
    queryFn: ({ pageParam }) => api.admin.listTitles({ ...filters, cursor: pageParam }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** GET /admin/titles/{id} — metadata, seasons/episodes with markers, media files. */
export function useAdminTitle(titleId: string | null | undefined, options?: QueryOptions<AdminTitleDetail>) {
  const api = useApi();
  const scope = useAdminScope();
  const id = titleId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.title(id),
    queryFn: () => api.admin.getTitle(id),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/** A title changed: its admin detail, the admin lists and the viewers' catalog. */
export const invalidateTitle = (queryClient: QueryClient, titleId: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.title(titleId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.titlesAll(), exact: false }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.collectionsAll() }),
    invalidateCatalog(queryClient),
  ]);

/** PATCH /admin/titles/{id} — edit / lock / hide; the response replaces the cached detail. */
export function useAdminUpdateTitle() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminUpdateTitleRequest }) =>
      api.admin.updateTitle(id, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.admin.title(detail.id), detail);
      return invalidateTitle(queryClient, detail.id);
    },
  });
}

/** PATCH /admin/seasons/{id} — release date of a season ("Coming soon"); answers the whole title detail. */
export function useAdminUpdateSeason() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminUpdateSeasonRequest }) =>
      api.admin.updateSeason(id, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.admin.title(detail.id), detail);
      return invalidateTitle(queryClient, detail.id);
    },
  });
}

/** PATCH /admin/episodes/{id} — name, overview, skip-intro / credits markers. */
export function useAdminUpdateEpisode() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminUpdateEpisodeRequest }) =>
      api.admin.updateEpisode(id, input),
    onSuccess: (episode) => invalidateTitle(queryClient, episode.titleId),
  });
}

/** POST /admin/titles/{id}/markers/detect — runs in the background; the episodes list refreshes as it finishes. */
export function useAdminDetectMarkers() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (titleId: string) => api.admin.detectMarkers(titleId),
    onSuccess: (_result, titleId) => invalidateTitle(queryClient, titleId),
  });
}

// ---- collections -----------------------------------------------------------------------------------------------

export function useAdminCollections(kind?: AdminCollectionKind, options?: QueryOptions<AdminCollection[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.collections(kind),
    queryFn: () => api.admin.listCollections({ kind }),
    enabled: isEnabled(scope, options),
  });
}

export function useAdminCollection(
  collectionId: string | null | undefined,
  options?: QueryOptions<AdminCollectionDetail>,
) {
  const api = useApi();
  const scope = useAdminScope();
  const id = collectionId ?? '';
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.collection(id),
    queryFn: () => api.admin.getCollection(id),
    enabled: isEnabled(scope, options, id.length > 0),
  });
}

/** Collections appear as home rows and on title pages. */
const afterCollectionChange = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.collectionsAll() }),
    invalidateCatalog(queryClient),
  ]);

export function useAdminCreateCollection() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminCreateCollectionInput) => api.admin.createCollection(input),
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.admin.collection(detail.id), detail);
      return afterCollectionChange(queryClient);
    },
  });
}

export function useAdminUpdateCollection() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminUpdateCollectionRequest }) =>
      api.admin.updateCollection(id, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.admin.collection(detail.id), detail);
      return afterCollectionChange(queryClient);
    },
  });
}

export function useAdminDeleteCollection() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.admin.deleteCollection(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.admin.collection(id) });
      return afterCollectionChange(queryClient);
    },
  });
}

// ---- settings ------------------------------------------------------------------------------------------------

export function useAdminSettings(options?: QueryOptions<AdminSettings>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.settings(),
    queryFn: () => api.admin.getSettings(),
    enabled: isEnabled(scope, options),
  });
}

/** PATCH /admin/settings — server name / billing / metadata settings surface in system info and provider status. */
export function useAdminUpdateSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: Record<string, unknown>) => api.admin.updateSettings(values),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.admin.settings(), settings);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.public.systemInfo() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.metadataStatus() }),
      ]);
    },
  });
}

// ---- streams, audit, jobs --------------------------------------------------------------------------------------

/** GET /admin/sessions — "Now playing"; polls every 10 s by default. */
export function useAdminSessions(options?: QueryOptions<AdminActiveSession[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    refetchInterval: 10_000,
    ...options,
    queryKey: queryKeys.admin.sessions(),
    queryFn: () => api.admin.listSessions(),
    enabled: isEnabled(scope, options),
  });
}

/** DELETE /admin/sessions/{id} — stop a stream (the player halts on its next heartbeat). */
export function useAdminStopSession() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => api.admin.stopSession(sessionId),
    onSuccess: (_data, sessionId) => {
      queryClient.setQueryData<AdminActiveSession[]>(queryKeys.admin.sessions(), (list) =>
        list?.filter((s) => s.id !== sessionId),
      );
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.sessions() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.admin.usersAll() }),
      ]);
    },
  });
}

export type AdminAuditFilters = Omit<AdminAuditListOptions, 'cursor'>;

/** GET /admin/audit — infinite, newest first. */
export function useAdminAudit(
  filters: AdminAuditFilters = {},
  options?: InfiniteQueryOptions<AdminAuditPage>,
) {
  const api = useApi();
  const scope = useAdminScope();
  return useInfiniteQuery({
    placeholderData: keepPreviousData,
    ...options,
    queryKey: queryKeys.admin.audit(filters),
    queryFn: ({ pageParam }) => api.admin.audit({ ...filters, cursor: pageParam }),
    initialPageParam: null as Cursor,
    getNextPageParam: nextCursor,
    enabled: isEnabled(scope, options),
  });
}

/** GET /admin/jobs — pg-boss queue overview. */
export function useAdminJobs(options?: QueryOptions<AdminJobQueue[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.jobs(),
    queryFn: () => api.admin.jobs(),
    enabled: isEnabled(scope, options),
  });
}
