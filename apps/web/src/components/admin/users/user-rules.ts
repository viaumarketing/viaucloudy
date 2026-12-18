import type { AdminUser, SubscriptionProvider, UserRole } from '@vyntrix/contracts';
import { routes } from '@/lib/routes';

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

/**
 * How the account got its access: `manual` from staff or an invite link, `free` the default level at sign-up,
 * `stripe` bought when servers could still sell plans (an earlier version; kept until that period ends).
 */
const PROVIDER_LABELS: Record<SubscriptionProvider, string> = {
  manual: 'Given',
  free: 'Default level',
  stripe: 'Bought earlier',
};

export const formatProvider = (provider: SubscriptionProvider): string => PROVIDER_LABELS[provider] ?? provider;

/** Client-side access filter of the users table (the API filters by text, role and status only). */
export const ACCESS_FILTERS = ['any', 'with', 'none'] as const;
export type AccessFilter = (typeof ACCESS_FILTERS)[number];

export const isAccessFilter = (value: unknown): value is AccessFilter =>
  typeof value === 'string' && (ACCESS_FILTERS as readonly string[]).includes(value);

/**
 * `with`: the account has access now. `none`: a member without access, waiting for the owner (staff always have
 * access to their own server, so they never wait).
 */
export function matchesAccessFilter(user: Pick<AdminUser, 'subscription' | 'role'>, filter: AccessFilter): boolean {
  switch (filter) {
    case 'with':
      return user.subscription !== null;
    case 'none':
      return user.subscription === null && user.role === 'user';
    default:
      return true;
  }
}

/** `/admin/users?access=none`: members waiting for access (the dashboard links here). */
export const adminUsersWaitingHref = (): string => `${routes.adminUsers}?access=none`;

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
