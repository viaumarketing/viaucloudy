import { ApiError } from '@vyntrix/api-client';
import type { StreamLimitDetails } from '@vyntrix/contracts';
import { isAbortError } from '../lib/errors';

export type PlaybackErrorCode =
  | 'stream_limit_reached'
  | 'subscription_required'
  | 'content_not_in_plan'
  /** Scheduled release: not playable before `availableFrom` (the message says when). */
  | 'coming_soon'
  | 'maturity_restricted'
  | 'profile_required'
  | 'not_found'
  | 'unsupported_media'
  | 'transcode_limit_reached'
  | 'transcode_failed'
  /** The server ended the stream (admin, timeout, another stream on this device …); see `reason`. */
  | 'stream_ended'
  | 'network'
  /** The player itself failed (decode / media error). */
  | 'player'
  | 'unknown';

export interface PlaybackError {
  code: PlaybackErrorCode;
  /** Default English copy; apps may localise by `code` / `reason`. */
  message: string;
  /** A retry (same title, current position) can succeed. */
  retryable: boolean;
  /** Server stop reason (`killed_by_admin`, `timeout`, `replaced`, `device_revoked` …) for `stream_ended`. */
  reason?: string;
  /** `coming_soon`: the release date (ISO). */
  availableFrom?: string;
  /** `stream_limit_reached`: who is watching (from the error details). */
  streamLimit?: StreamLimitDetails;
  cause?: unknown;
}

const MESSAGES: Record<PlaybackErrorCode, string> = {
  stream_limit_reached:
    'All the screens your access allows are in use. Stop watching on another device to continue here.',
  subscription_required: 'Your account doesn’t have access to this server right now. Ask the server owner to give you access.',
  content_not_in_plan: 'This title isn’t included in your access. Ask the server owner if you’d like to watch it.',
  coming_soon: 'This isn’t available yet. Check back on its release date.',
  maturity_restricted: 'This title isn’t available on this profile.',
  profile_required: 'Choose a profile to start watching.',
  not_found: 'This title is no longer available.',
  unsupported_media: 'This video can’t be played on this device.',
  transcode_limit_reached: 'The server is busy preparing other streams. Try again in a moment.',
  transcode_failed: 'This video couldn’t be prepared for playback.',
  stream_ended: 'Playback was stopped.',
  network: 'Can’t reach the server. Check your connection and try again.',
  player: 'Something went wrong during playback.',
  unknown: 'Something went wrong. Please try again.',
};

const STOP_MESSAGES: Record<string, string> = {
  killed_by_admin: 'Playback was stopped by the server administrator.',
  timeout: 'Playback paused for too long and was stopped.',
  replaced: 'Another video started playing on this device.',
  device_revoked: 'This device was signed out.',
  profile_deleted: 'This profile was deleted.',
};

const RETRYABLE: ReadonlySet<PlaybackErrorCode> = new Set([
  'transcode_limit_reached',
  'transcode_failed',
  'network',
  'player',
  'unknown',
  'stream_ended',
]);

function make(code: PlaybackErrorCode, extra: Partial<PlaybackError> = {}): PlaybackError {
  return { code, message: MESSAGES[code], retryable: RETRYABLE.has(code), ...extra };
}

const API_CODES: Record<string, PlaybackErrorCode> = {
  stream_limit_reached: 'stream_limit_reached',
  subscription_required: 'subscription_required',
  content_not_in_plan: 'content_not_in_plan',
  coming_soon: 'coming_soon',
  maturity_restricted: 'maturity_restricted',
  profile_required: 'profile_required',
  not_found: 'not_found',
  unsupported_media: 'unsupported_media',
  transcode_limit_reached: 'transcode_limit_reached',
  transcode_failed: 'transcode_failed',
  stream_ended: 'stream_ended',
};

const isStreamLimitDetails = (value: unknown): value is StreamLimitDetails =>
  typeof value === 'object' && value !== null && Array.isArray((value as StreamLimitDetails).activeSessions);

/** Maps a failed playback API call (or any thrown error) to a `PlaybackError`. */
export function mapPlaybackError(err: unknown): PlaybackError {
  if (err instanceof ApiError) {
    // A non-JSON 5xx comes from a proxy in front of the server (502/503/504): treat like being offline.
    const code =
      API_CODES[err.code] ?? (err.code === 'http_error' && err.status >= 500 ? 'network' : 'unknown');
    if (code === 'coming_soon') {
      const details = err.details as { availableFrom?: unknown } | undefined;
      return make(code, {
        cause: err,
        // The server's message names the date ("Coming soon: available on December 12, 2026.").
        message: err.message || MESSAGES.coming_soon,
        ...(typeof details?.availableFrom === 'string' ? { availableFrom: details.availableFrom } : {}),
      });
    }
    if (code === 'stream_limit_reached' && isStreamLimitDetails(err.details)) {
      const n = err.details.maxStreams;
      return make(code, {
        cause: err,
        streamLimit: err.details,
        message: `Your access allows ${n} screen${n === 1 ? '' : 's'} at a time. Stop watching on another device to continue here.`,
      });
    }
    return make(code, { cause: err });
  }
  if (isAbortError(err)) return make('unknown', { cause: err });
  // fetch rejects with a TypeError when the server is unreachable.
  return make(err instanceof TypeError ? 'network' : 'unknown', { cause: err });
}

/** Maps the `stop.reason` of a heartbeat response. */
export function playbackErrorFromStopReason(reason: string): PlaybackError {
  if (reason === 'subscription_ended') return make('subscription_required', { reason });
  if (reason === 'stream_limit_reached') return make('stream_limit_reached', { reason });
  if (reason === 'transcode_limit_reached') return make('transcode_limit_reached', { reason });
  return make('stream_ended', {
    reason,
    message: STOP_MESSAGES[reason] ?? MESSAGES.stream_ended,
    retryable: reason !== 'device_revoked' && reason !== 'profile_deleted',
  });
}

export const playerError = (cause: unknown): PlaybackError => make('player', { cause });
