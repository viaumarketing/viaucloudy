import type {
  AdminPlan,
  BillingInvoice,
  BillingRedirect,
  CreatePlanInput,
  OkResponse,
  Plan,
  SubscriptionSummary,
  UpdatePlanInput,
} from '@viaucloudy/contracts';
import type { HttpClient } from './http';

export interface GrantSubscriptionInput {
  planId: string;
  /** ISO timestamp when the grant ends; null/omitted = no expiry. */
  currentPeriodEnd?: string | null;
  note?: string | null;
}

/** Client for the `billing` domain (see docs/API.md). Owned by the server `billing` module. */
export class BillingApi {
  constructor(protected readonly http: HttpClient) {}

  // ---- storefront / account ------------------------------------------------------------------------

  /** Purchasable plans for the pricing page (public). */
  plans(): Promise<Plan[]> {
    return this.http.request<Plan[]>('GET', '/plans', { auth: false });
  }

  /** The signed-in account's current subscription, or null. */
  subscription(): Promise<SubscriptionSummary | null> {
    return this.http.request<SubscriptionSummary | null>('GET', '/billing/subscription');
  }

  /**
   * Start a subscription. Paid plans return a Stripe Checkout URL (redirect the browser there); free plans
   * activate immediately and return `${PUBLIC_URL}/account?subscribed=1`.
   */
  checkout(planId: string): Promise<BillingRedirect> {
    return this.http.request<BillingRedirect>('POST', '/billing/checkout', { body: { planId } });
  }

  /** Switch plans (Stripe prorates the difference). */
  changePlan(planId: string): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', '/billing/change-plan', { body: { planId } });
  }

  /** Cancel at the end of the current period (manual/free subscriptions end immediately). */
  cancel(): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', '/billing/cancel', { body: {} });
  }

  /** Undo a pending cancellation. */
  resume(): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', '/billing/resume', { body: {} });
  }

  /** Stripe Billing Portal URL (payment methods, invoices, cancellation). */
  portal(): Promise<BillingRedirect> {
    return this.http.request<BillingRedirect>('POST', '/billing/portal', { body: {} });
  }

  /** Billing history, newest first. Empty for accounts that never paid through Stripe. */
  invoices(opts: { limit?: number } = {}): Promise<BillingInvoice[]> {
    return this.http.request<BillingInvoice[]>('GET', '/billing/invoices', { query: { limit: opts.limit } });
  }

  // ---- admin (role admin/owner) ---------------------------------------------------------------------

  /** Every plan incl. inactive ones, with subscriber counts and Stripe ids. */
  adminListPlans(): Promise<AdminPlan[]> {
    return this.http.request<AdminPlan[]>('GET', '/admin/plans');
  }

  adminCreatePlan(input: CreatePlanInput): Promise<AdminPlan> {
    return this.http.request<AdminPlan>('POST', '/admin/plans', { body: input });
  }

  adminUpdatePlan(id: string, input: UpdatePlanInput): Promise<AdminPlan> {
    return this.http.request<AdminPlan>('PATCH', `/admin/plans/${encodeURIComponent(id)}`, { body: input });
  }

  /** Fails with 409 `conflict` when the plan has (or had) subscribers — deactivate it instead. */
  adminDeletePlan(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/plans/${encodeURIComponent(id)}`);
  }

  /**
   * Grant or replace a manual (complimentary) subscription. With `force`, an existing Stripe subscription is
   * canceled immediately at Stripe; otherwise such users are refused with 409.
   */
  adminGrantSubscription(userId: string, input: GrantSubscriptionInput, opts: { force?: boolean } = {}): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', `/admin/users/${encodeURIComponent(userId)}/subscription`, {
      body: input,
      query: { force: opts.force ? 'true' : undefined },
    });
  }

  /** Revoke manual/free subscriptions and cancel Stripe subscriptions immediately. */
  adminRevokeSubscription(userId: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/users/${encodeURIComponent(userId)}/subscription`);
  }
}
