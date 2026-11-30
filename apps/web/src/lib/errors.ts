import { ApiError } from '@viaucloudy/api-client';
import { isTransientError, rateLimitMessage } from '@viaucloudy/app-core';

/** User-facing wording for API error codes. Clients branch on `code`, never on server message text. */
const MESSAGES: Record<string, string> = {
  validation_failed: 'Some of the details are not valid. Check the form and try again.',
  unauthorized: 'Your session has ended. Sign in again to continue.',
  forbidden: 'You do not have permission to do that.',
  not_found: 'We could not find what you were looking for.',
  conflict: 'That conflicts with something that already exists.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  invalid_credentials: 'The email or password is incorrect.',
  account_disabled: 'This account has been disabled. Contact the server owner for help.',
  profile_required: 'Choose a profile to continue.',
  profile_pin_required: 'This profile is locked. Enter its PIN.',
  invalid_pin: 'That PIN is not correct.',
  profile_limit_reached: 'Your plan does not allow more profiles.',
  subscription_required: 'You need an active plan to watch.',
  stream_limit_reached: 'Too many screens are watching on this account right now.',
  content_not_in_plan: 'This title is not included in your plan.',
  maturity_restricted: 'This title is not available on this profile.',
  billing_not_configured: 'Payments are not set up on this server yet.',
  payment_provider_error: 'The payment provider did not respond. Try again in a moment.',
  invalid_token: 'This link is invalid or has expired.',
  metadata_not_configured: 'Metadata providers are not configured yet.',
  metadata_provider_error: 'The metadata provider did not respond. Try again later.',
  internal_error: 'Something went wrong on the server.',
};

const ownString = (table: Partial<Record<string, string>>, key: string): string | undefined => {
  const value = Object.hasOwn(table, key) ? table[key] : undefined;
  return typeof value === 'string' ? value : undefined;
};

export interface DescribedError {
  code: string | null;
  status: number | null;
  message: string;
  /** Network problems and 5xx: retrying may help. */
  retryable: boolean;
}

/** Turns anything thrown by the api-client (or fetch) into a message fit for the UI. */
export function describeError(
  error: unknown,
  overrides: Partial<Record<string, string>> = {},
): DescribedError {
  if (error instanceof ApiError) {
    // Own keys only: a code such as `constructor` must not pick up an Object.prototype member.
    // 429: the server says what was limited (and the wait, when the answer carried Retry-After); the override /
    // default copy is the fallback for a bare answer.
    const limited =
      error.code === 'rate_limited'
        ? rateLimitMessage(error, ownString(overrides, error.code) ?? MESSAGES.rate_limited)
        : null;
    const message =
      limited ??
      ownString(overrides, error.code) ??
      ownString(MESSAGES, error.code) ??
      (error.status >= 500
        ? 'The server ran into a problem. Try again in a moment.'
        : 'That did not work. Try again.');
    return { code: error.code, status: error.status, message, retryable: isTransientError(error) };
  }
  if (error instanceof TypeError) {
    return {
      code: null,
      status: null,
      message: overrides.network ?? 'Cannot reach the server. Check your connection and try again.',
      retryable: true,
    };
  }
  return { code: null, status: null, message: 'Something went wrong. Try again.', retryable: true };
}

/** Top-level field of a request schema error (`instancePath: '/email'`) or a zod issue (`path: ['email']`). */
function issueField(issue: Record<string, unknown>): string | null {
  const { path, instancePath } = issue;
  if (Array.isArray(path)) return typeof path[0] === 'string' ? path[0] : null;
  if (typeof instancePath === 'string') return instancePath.split('/')[1] ?? null;
  return null;
}

/**
 * Field errors sent with `validation_failed`, keyed by top-level field name. `details` is a list of request
 * schema errors (`instancePath`) or zod issues (`path`); anything else in it is ignored.
 */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== 'validation_failed') return {};
  const issues: unknown[] = Array.isArray(error.details) ? error.details : [];
  const out: Record<string, string> = {};
  for (const issue of issues) {
    if (typeof issue !== 'object' || issue === null) continue;
    const record = issue as Record<string, unknown>;
    const key = issueField(record);
    const { message } = record;
    if (key && typeof message === 'string' && message && !out[key]) out[key] = message;
  }
  return out;
}
