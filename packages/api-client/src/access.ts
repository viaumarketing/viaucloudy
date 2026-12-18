import type {
  AdminInvite,
  AdminPlan,
  CreatedInvite,
  CreateInviteInput,
  CreatePlanInput,
  InvitePreview,
  OkResponse,
  SubscriptionSummary,
  UpdatePlanInput,
} from '@vyntrix/contracts';
import type { HttpClient } from './http';

export interface GrantSubscriptionInput {
  planId: string;
  /** ISO timestamp when the access ends; null/omitted = no end date. */
  currentPeriodEnd?: string | null;
  note?: string | null;
}

/**
 * Client for the `access` domain (see docs/API.md): access levels, the access of each account and invite links.
 * Owned by the server `access` module. The API keeps the older words: a level is a `plan`, an account's access a
 * `subscription`.
 */
export class AccessApi {
  constructor(protected readonly http: HttpClient) {}

  // ---- invite links (people) -----------------------------------------------------------------------

  /** What an invite link gives (public). 404 `invite_invalid` when it cannot be used. */
  invite(code: string): Promise<InvitePreview> {
    return this.http.request<InvitePreview>('GET', `/invites/${encodeURIComponent(code)}`, { auth: false });
  }

  /** Use an invite link with the signed-in account (replaces the access it has). */
  redeemInvite(code: string): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', '/invites/redeem', { body: { code } });
  }

  // ---- admin (role admin/owner) ---------------------------------------------------------------------

  /** Every access level incl. inactive ones, with account counts. */
  adminListPlans(): Promise<AdminPlan[]> {
    return this.http.request<AdminPlan[]>('GET', '/admin/plans');
  }

  adminCreatePlan(input: CreatePlanInput): Promise<AdminPlan> {
    return this.http.request<AdminPlan>('POST', '/admin/plans', { body: input });
  }

  adminUpdatePlan(id: string, input: UpdatePlanInput): Promise<AdminPlan> {
    return this.http.request<AdminPlan>('PATCH', `/admin/plans/${encodeURIComponent(id)}`, { body: input });
  }

  /** Fails with 409 `conflict` when accounts have (or had) the level — deactivate it instead. */
  adminDeletePlan(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/plans/${encodeURIComponent(id)}`);
  }

  /** Give an account an access level (replaces the access it has). */
  adminGrantSubscription(userId: string, input: GrantSubscriptionInput): Promise<SubscriptionSummary> {
    return this.http.request<SubscriptionSummary>('POST', `/admin/users/${encodeURIComponent(userId)}/subscription`, { body: input });
  }

  /** Take an account's access away now. 404 when it has none. */
  adminRevokeSubscription(userId: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/users/${encodeURIComponent(userId)}/subscription`);
  }

  /** Invite links, newest first. */
  adminListInvites(): Promise<AdminInvite[]> {
    return this.http.request<AdminInvite[]>('GET', '/admin/invites');
  }

  /** Make an invite link. The returned `url` is shown only now: the server keeps a hash of the code. */
  adminCreateInvite(input: CreateInviteInput): Promise<CreatedInvite> {
    return this.http.request<CreatedInvite>('POST', '/admin/invites', { body: input });
  }

  /** Stop an invite link from working (accounts that joined keep their access). */
  adminRevokeInvite(id: string): Promise<OkResponse> {
    return this.http.request<OkResponse>('DELETE', `/admin/invites/${encodeURIComponent(id)}`);
  }
}
