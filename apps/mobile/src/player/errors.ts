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

/** Try again can help (never for a title that is not released yet). */
export function canRetryPlayback(error: Pick<PlaybackError, 'retryable' | 'cause'>): boolean {
  return error.retryable && comingSoonMessage(error) === null;
}
