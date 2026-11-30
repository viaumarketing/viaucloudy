import type { PlaybackSnapshot } from '@viaucloudy/app-core';
import { DEFAULT_AUTOPLAY_COUNTDOWN_MS } from '@viaucloudy/app-core';

/** Whole seconds left of the autoplay countdown ("Next episode in 7"), never below 0; null without countdown. */
export function countdownSeconds(countdownMs: number | null | undefined): number | null {
  if (countdownMs === null || countdownMs === undefined || !Number.isFinite(countdownMs)) return null;
  return Math.max(0, Math.ceil(countdownMs / 1000));
}

/** How much of the countdown has run (0 → 1), for the progress ring. */
export function countdownElapsed(
  countdownMs: number | null | undefined,
  totalMs: number = DEFAULT_AUTOPLAY_COUNTDOWN_MS,
): number {
  if (countdownMs === null || countdownMs === undefined || !(totalMs > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - countdownMs / totalMs));
}

/**
 * What the credits / end of an episode shows:
 *  - `countdown`: up-next card counting down to autoplay (profile autoplay on);
 *  - `next-button`: up-next card with a "Next episode" button (autoplay off, or after "Watch credits" ended);
 *  - `next-pill`: credits running after "Watch credits" — a small "Next episode" button stays;
 *  - `skip-credits`: in the credits with nothing after it (movie, last episode): jump to the end;
 *  - `ended`: finished without anything next — the end screen;
 *  - `ended-next`: finished, next episode waiting (autoplay off) — end screen with the next episode;
 *  - `none`.
 */
export type CreditsMode =
  | 'none'
  | 'countdown'
  | 'next-button'
  | 'next-pill'
  | 'skip-credits'
  | 'ended'
  | 'ended-next';

export function creditsMode(
  state: Pick<PlaybackSnapshot, 'status' | 'upNext' | 'inCredits' | 'nextEpisode'>,
): CreditsMode {
  if (state.status === 'ended') return state.upNext ? 'ended-next' : 'ended';
  if (state.status === 'error' || state.status === 'idle' || state.status === 'starting') return 'none';
  if (state.upNext) return state.upNext.countdownMs === null ? 'next-button' : 'countdown';
  if (state.inCredits) return state.nextEpisode ? 'next-pill' : 'skip-credits';
  return 'none';
}
