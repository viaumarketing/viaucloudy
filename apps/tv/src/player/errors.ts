import type { PlaybackError } from '@viaucloudy/app-core';

/**
 * The server refused to start a title or season released on a later date (403 `coming_soon`): its own message
 * ("Coming soon: available on December 12, 2026."), else null. The shared controller reports it as an `unknown`
 * error, so the code is read from the API error it carries. Pure, unit tested.
 */
export function comingSoonMessage(error: Pick<PlaybackError, 'cause'>): string | null {
  const cause = error.cause as { code?: unknown; message?: unknown } | null | undefined;
  if (!cause || typeof cause !== 'object' || cause.code !== 'coming_soon') return null;
  return typeof cause.message === 'string' && cause.message ? cause.message : 'Coming soon.';
}

/**
 * Errors the viewer can fix by trying again: the controller's retryable ones, and screens in use (stop one of
 * them, then Try again plays here) — never a title that is not released yet. Pure, unit tested.
 */
export function isRetryable(
  error: Pick<PlaybackError, 'code' | 'retryable'> & Partial<Pick<PlaybackError, 'cause'>>,
): boolean {
  if (comingSoonMessage(error) !== null) return false;
  return error.retryable || error.code === 'stream_limit_reached';
}
