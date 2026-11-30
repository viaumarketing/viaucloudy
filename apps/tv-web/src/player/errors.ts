import type { PlaybackError } from '@viaucloudy/app-core';

/**
 * Errors the viewer can fix by trying again: the controller's retryable ones, and screens in use (stop one of
 * them, then Try again plays here). Copied from apps/tv. Pure, unit tested.
 */
export function isRetryable(error: Pick<PlaybackError, 'code' | 'retryable'>): boolean {
  return error.retryable || error.code === 'stream_limit_reached';
}
