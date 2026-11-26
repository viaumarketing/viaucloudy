import { ApiError } from '@viaucloudy/api-client';
import type { ErrorCode } from '@viaucloudy/contracts';

/** True for an `ApiError`, optionally with one of the given codes. */
export function isApiError(err: unknown, ...codes: Array<ErrorCode | (string & {})>): err is ApiError {
  return err instanceof ApiError && (codes.length === 0 || codes.includes(err.code));
}

/** The `ApiError` code of an error, or null for network/other errors. */
export function errorCode(err: unknown): string | null {
  return err instanceof ApiError ? err.code : null;
}

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

/**
 * Failures where the server never answered with an API error (offline, DNS, CORS, proxy 502/503/504 ...):
 * worth retrying, never a reason to sign the user out.
 */
export function isTransientError(err: unknown): boolean {
  if (err instanceof ApiError) return err.status >= 500 || err.status === 0 || err.code === 'http_error';
  return !isAbortError(err);
}
