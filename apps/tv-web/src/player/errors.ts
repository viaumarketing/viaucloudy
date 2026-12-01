import { isApiError, type PlaybackError } from '@viaucloudy/app-core';

/**
 * The server's message for a 403 `coming_soon` (a scheduled title or season: "Coming soon: available on December
 * 12, 2026."), else null. app-core may report it as a generic error; the player shows it as is, with no Try again.
 * Pure, unit tested.
 */
export function comingSoonMessage(error: Pick<PlaybackError, 'code'> & { cause?: unknown; message?: string }): string | null {
  if (isApiError(error.cause, 'coming_soon')) return error.cause.message || null;
  if ((error.code as string) === 'coming_soon') return error.message || null;
  return null;
}

/**
 * Errors the viewer can fix by trying again: the controller's retryable ones, and screens in use (stop one of
 * them, then Try again plays here) — never a title that is not released yet. Copied from apps/tv. Pure, unit tested.
 */
export function isRetryable(error: Pick<PlaybackError, 'code' | 'retryable'> & { cause?: unknown }): boolean {
  if (comingSoonMessage(error)) return false;
  return error.retryable || error.code === 'stream_limit_reached';
}
