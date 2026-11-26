import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { GrantSubscriptionInput } from '../lib/apiTypes';
import type {
  AdminPlan,
  BillingInvoice,
  CreatePlanInput,
  Plan,
  SubscriptionSummary,
  UpdatePlanInput,
} from '@viaucloudy/contracts';
import { useApi, useSessionStore } from '../client/context';
import type { SessionStore } from '../session/store';
import { queryKeys } from './keys';
import { isEnabled, useAccountScope, useAdminScope, type QueryOptions } from './options';

// ---- storefront / account -----------------------------------------------------------------------------------

/** GET /plans — what the pricing page renders (public). */
export function usePlans(options?: QueryOptions<Plan[]>) {
  const api = useApi();
  return useQuery({
    staleTime: 5 * 60_000,
    ...options,
    queryKey: queryKeys.public.plans(),
    queryFn: () => api.billing.plans(),
    enabled: options?.enabled ?? true,
  });
}

/** GET /billing/subscription — the account's current subscription or null. */
export function useSubscription(options?: QueryOptions<SubscriptionSummary | null>) {
  const api = useApi();
  const scope = useAccountScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.account.subscription(),
    queryFn: () => api.billing.subscription(),
    enabled: isEnabled(scope, options),
  });
}

/** GET /billing/invoices — billing history, newest first. */
export function useInvoices(opts: { limit?: number } = {}, options?: QueryOptions<BillingInvoice[]>) {
  const api = useApi();
  const scope = useAccountScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.account.invoices(opts.limit),
    queryFn: () => api.billing.invoices({ limit: opts.limit }),
    enabled: isEnabled(scope, options),
  });
}

/**
 * The subscription decides entitlements (`me`), plan library access and quality (every profile's catalog), and
 * the billing history. Called after every successful subscription change.
 */
async function afterSubscriptionChange(
  queryClient: QueryClient,
  session: SessionStore,
  summary?: SubscriptionSummary,
) {
  if (summary) queryClient.setQueryData(queryKeys.account.subscription(), summary);
  await Promise.all([
    session.refreshMe(),
    queryClient.invalidateQueries({ queryKey: queryKeys.account.subscription() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.account.invoicesAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.profile.all }),
  ]);
}

/**
 * POST /billing/checkout → `{ url }`: redirect there (Stripe Checkout). Free plans activate immediately (the
 * URL is the account page), so the subscription and `me` are refreshed either way.
 */
export function useCheckout() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => api.billing.checkout(planId),
    onSuccess: () => afterSubscriptionChange(queryClient, session),
  });
}

/** POST /billing/portal → `{ url }` of the Stripe Billing Portal. */
export function useBillingPortal() {
  const api = useApi();
  return useMutation({ mutationFn: () => api.billing.portal() });
}

/** POST /billing/change-plan — refreshes subscription, `me` and the catalog (library access may change). */
export function useChangePlan() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => api.billing.changePlan(planId),
    onSuccess: (summary) => afterSubscriptionChange(queryClient, session, summary),
  });
}

/** POST /billing/cancel — at period end (manual/free subscriptions end now). */
export function useCancelSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.billing.cancel(),
    onSuccess: (summary) => afterSubscriptionChange(queryClient, session, summary),
  });
}

/** POST /billing/resume — undo a pending cancellation. */
export function useResumeSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.billing.resume(),
    onSuccess: (summary) => afterSubscriptionChange(queryClient, session, summary),
  });
}

// ---- admin: plans & grants ----------------------------------------------------------------------------------

/** GET /admin/plans — every plan incl. inactive, with subscriber counts. */
export function useAdminPlans(options?: QueryOptions<AdminPlan[]>) {
  const api = useApi();
  const scope = useAdminScope();
  return useQuery({
    ...options,
    queryKey: queryKeys.admin.plans(),
    queryFn: () => api.billing.adminListPlans(),
    enabled: isEnabled(scope, options),
  });
}

/** Plans feed the pricing page and the dashboard's per-plan stats. */
const invalidatePlans = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.plans() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.public.plans() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
  ]);

export function useAdminCreatePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlanInput) => api.billing.adminCreatePlan(input),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

export function useAdminUpdatePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdatePlanInput }) =>
      api.billing.adminUpdatePlan(id, input),
    onSuccess: (plan) => {
      queryClient.setQueryData<AdminPlan[]>(queryKeys.admin.plans(), (list) =>
        list?.map((p) => (p.id === plan.id ? plan : p)),
      );
      return invalidatePlans(queryClient);
    },
  });
}

/** 409 `conflict` when the plan has (or had) subscribers — deactivate it instead. */
export function useAdminDeletePlan() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.billing.adminDeletePlan(id),
    onSuccess: () => invalidatePlans(queryClient),
  });
}

/** Changes to someone's subscription show up in the user list/detail, stats and plan subscriber counts. */
async function afterGrantChange(queryClient: QueryClient, session: SessionStore, userId: string) {
  const state = session.getSnapshot();
  const isSelf = state.status === 'signedIn' && state.me.user.id === userId;
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.usersAll() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.stats() }),
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.plans() }),
    isSelf ? afterSubscriptionChange(queryClient, session) : undefined,
  ]);
}

export interface GrantSubscriptionVariables extends GrantSubscriptionInput {
  userId: string;
  /** Cancel an existing Stripe subscription at Stripe first (otherwise 409). */
  force?: boolean;
}

/** POST /admin/users/{id}/subscription — grant/replace a complimentary subscription. */
export function useAdminGrantSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, force, ...input }: GrantSubscriptionVariables) =>
      api.billing.adminGrantSubscription(userId, input, { force }),
    onSuccess: (_summary, { userId }) => afterGrantChange(queryClient, session, userId),
  });
}

/** DELETE /admin/users/{id}/subscription — revoke grants / cancel Stripe immediately. */
export function useAdminRevokeSubscription() {
  const api = useApi();
  const session = useSessionStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.billing.adminRevokeSubscription(userId),
    onSuccess: (_data, userId) => afterGrantChange(queryClient, session, userId),
  });
}
