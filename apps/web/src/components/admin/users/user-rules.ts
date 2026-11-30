import type { AdminUserSubscription, SubscriptionProvider, UserRole } from '@viaucloudy/contracts';

export interface StaffPermissions {
  canChangeRole: boolean;
  canDisable: boolean;
  canDelete: boolean;
  canEditName: boolean;
  /** Why the account actions are limited (null when everything is allowed). */
  reason: string | null;
}

/**
 * The API's staff rules, so the UI only offers what will work: only the owner grants / revokes admin and changes
 * other admins; the owner's role never changes and the owner is never disabled or deleted; nobody disables or
 * deletes their own account.
 */
export function staffPermissions(
  actor: { id: string; role: UserRole },
  target: { id: string; role: UserRole },
): StaffPermissions {
  const self = actor.id === target.id;
  if (target.role === 'owner') {
    return {
      canChangeRole: false,
      canDisable: false,
      canDelete: false,
      canEditName: self,
      reason: self
        ? 'You are the owner of this server: your account cannot be demoted, disabled or deleted.'
        : 'The owner’s account cannot be demoted, disabled or deleted.',
    };
  }
  if (target.role === 'admin' && actor.role !== 'owner') {
    return {
      canChangeRole: false,
      canDisable: false,
      canDelete: false,
      canEditName: self,
      reason: 'Only the owner can change other admins.',
    };
  }
  return {
    canChangeRole: actor.role === 'owner' && !self,
    canDisable: !self,
    canDelete: !self,
    canEditName: true,
    reason: self ? 'You cannot disable or delete your own account.' : null,
  };
}

export const ROLE_LABELS: Record<UserRole, string> = { owner: 'Owner', admin: 'Admin', user: 'Member' };

const PROVIDER_LABELS: Record<SubscriptionProvider, string> = {
  stripe: 'Stripe',
  manual: 'Complimentary',
  free: 'Free plan',
};

export const formatProvider = (provider: SubscriptionProvider): string => PROVIDER_LABELS[provider] ?? provider;

/** Client-side subscription filter of the members table (the API filters by text, role and status only). */
export const SUBSCRIPTION_FILTERS = ['any', 'subscribed', 'none', 'stripe', 'manual', 'free'] as const;
export type SubscriptionFilter = (typeof SUBSCRIPTION_FILTERS)[number];

export function matchesSubscriptionFilter(
  subscription: Pick<AdminUserSubscription, 'provider'> | null,
  filter: SubscriptionFilter,
): boolean {
  switch (filter) {
    case 'any':
      return true;
    case 'subscribed':
      return subscription !== null;
    case 'none':
      return subscription === null;
    default:
      return subscription?.provider === filter;
  }
}

/**
 * `<input type="date">` value → end of that day in the viewer's time zone as ISO, or null for no end date.
 * Returns 'past' when that day is already over and 'invalid' for anything unparsable.
 */
export function grantEndFromDateInput(value: string, now = new Date()): string | null | 'past' | 'invalid' {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return 'invalid';
  const end = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59);
  if (Number.isNaN(end.getTime()) || end.getDate() !== Number(match[3])) return 'invalid';
  if (end.getTime() <= now.getTime()) return 'past';
  return end.toISOString();
}
