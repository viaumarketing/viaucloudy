import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { GrantSubscriptionInput } from '../lib/apiTypes';
import type {
  AdminInvite,
  AdminPlan,
  CreateInviteInput,
  CreatePlanInput,
  InvitePreview,
  UpdatePlanInput,
} from '@vyntrix/contracts';
import { useApi, useSessionStore } from '../client/context';
import type { SessionStore } from '../session/store';
import { queryKeys } from './keys';
import { isEnabled, useAdminScope, type QueryOptions } from './options';

// ---- invite links (people) ----------------------------------------------------------------------------------

/** GET /invites/{code} — what an invite link gives (public). Fails with 404 `invite_invalid`. */
export function useInvite(code: string | null | undefined, options?: QueryOptions<InvitePreview>) {
  const api = useApi();
  return useQuery({
    retry: false,
    ...options,
    queryKey: queryKeys.public.invite(code ?? ''),
    queryFn: () => api.access.invite(code!),
    enabled: !!code && (options?.enabled ?? true),
  });
}

/**
 * The account's access decides entitlements (`me`), which libraries and which quality every profile's catalog
 * shows. Called after the signed-in account's access changed.
 */
async function afterOwnAccessChange(queryClient: QueryClient, session: SessionStore) {
  await Promise.all([session.refreshMe(), queryClient.invalidateQueries({ queryKey: queryKeys.profile.all })]);
}

/** POST /invites/redeem — the signed-in account uses an invite link; refreshes `me` and the catalog. */
export function useRedeemInvite() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.access.redeemInvite(code),
    onSuccess: () => afterOwnAccessChange(queryClient, session),
  });
}

// ---- admin: access levels, access, invite links -------------------------------------------------------------

/** GET /admin/plans — every access level incl. inactive, with account counts. */
export function useAdminPlans(options?: QueryOptions<AdminPlan[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.plans(),
    queryFn: () => api.access.adminListPlans(),
    enabled: isEnabled(scope, options),
  });
}

/** Levels feed the invite form and the dashboard's per-level numbers. */
const invalidatePlans = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.plans() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.invites() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
  ]);

export function useAdminCreatePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlanInput) => api.access.adminCreatePlan(input),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useAdminUpdatePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdatePlanInput }) => api.access.adminUpdatePlan(id, input),
    onSuccess: (plan) => {
      queryClient.setQueryData<AdminPlan[]>(queryKeys.admin.plans(), (list) => list?.map((p) => (p.id === plan.id ? plan : p)));
      return invalidatePlans(queryClient);
    },
  });
}

/** 409 `conflict` when accounts have (or had) the level — deactivate it instead. */
export function useAdminDeletePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.access.adminDeletePlan(id),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

/** Changes to someone's access show up in the user list/detail, stats and level account counts. */
async function afterGrantChange(queryClient: QueryClient, session: SessionStore, userId: string) {
  const state = session.getSnapshot();
  const isSelf = state.status === 'signedIn' && state.me.user.id === userId;
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.usersAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.plans() }),
    isSelf ? afterOwnAccessChange(queryClient, session) : undefined,
  ]);
}

export interface GrantSubscriptionVariables extends GrantSubscriptionInput {
  userId: string;
}

/** POST /admin/users/{id}/subscription — give an account an access level (replaces the access it has). */
export function useAdminGrantSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, ...input }: GrantSubscriptionVariables) => api.access.adminGrantSubscription(userId, input),
    onSuccess: (_summary, { userId }) => afterGrantChange(queryClient, session, userId),
  });
}

/** DELETE /admin/users/{id}/subscription — take an account's access away now. */
export function useAdminRevokeSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.access.adminRevokeSubscription(userId),
    onSuccess: (_data, userId) => afterGrantChange(queryClient, session, userId),
  });
}

/** GET /admin/invites — invite links, newest first. */
export function useAdminInvites(options?: QueryOptions<AdminInvite[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.invites(),
    queryFn: () => api.access.adminListInvites(),
    enabled: isEnabled(scope, options),
  });
}

/** POST /admin/invites → `{ invite, code, url }`. Show `url` now: it cannot be fetched again. */
export function useAdminCreateInvite() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInviteInput) => api.access.adminCreateInvite(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.invites() }),
  });
}

/** DELETE /admin/invites/{id} — the link stops working; people who joined keep their access. */
export function useAdminRevokeInvite() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.access.adminRevokeInvite(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.invites() }),
  });
}
