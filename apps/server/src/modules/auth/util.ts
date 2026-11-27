import { ErrorCodes, type EntitlementsSummary } from '@viaucloudy/contracts';
import { AppError } from '../../lib/errors';
import type { Entitlements } from '../../services/entitlements';

/** True for a Postgres unique-constraint violation (drizzle may wrap the driver error in `cause`). */
export function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 3; depth++) {
    if ((e as { code?: unknown }).code === '23505') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** True for a Postgres foreign-key violation: the row a write references was deleted meanwhile. */
export function isForeignKeyViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 3; depth++) {
    if ((e as { code?: unknown }).code === '23503') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export const invalidCredentials = (message = 'Incorrect email or password') =>
  new AppError(401, ErrorCodes.invalidCredentials, message);

/**
 * Wrong *current* password on an authenticated request. Deliberately 403, not 401: the API client treats
 * 401 as "access token expired" and would refresh + retry, then sign the user out.
 */
export const wrongCurrentPassword = () => new AppError(403, ErrorCodes.invalidCredentials, 'Current password is incorrect');

export const accountDisabled = () => new AppError(403, ErrorCodes.accountDisabled, 'This account has been disabled');

export const summarizeEntitlements = (e: Entitlements): EntitlementsSummary => ({
  active: e.active,
  planName: e.planName,
  maxStreams: e.maxStreams,
  maxProfiles: e.maxProfiles,
  maxQuality: e.maxQuality,
  downloadsEnabled: e.downloadsEnabled,
  isStaff: e.isStaff,
});
