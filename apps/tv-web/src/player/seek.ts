/**
 * Remote-friendly seeking: each left / right press moves a preview position; holding or pressing repeatedly in
 * the same direction accelerates (10 s → 20 s → 30 s → 60 s steps); the player jumps once the presses stop
 * (`SEEK_COMMIT_MS`). Copied from apps/tv. Pure, unit tested.
 */

export const SEEK_COMMIT_MS = 700;
/** Presses further apart than this start over at the smallest step. */
export const SEEK_CHAIN_MS = 900;

export interface SeekPreview {
  /** Where playback will continue (ms). */
  targetMs: number;
  /** 1 = forward, -1 = back. */
  direction: 1 | -1;
  /** Consecutive presses in this direction. */
  presses: number;
  lastPressAt: number;
  /** Size of the last step (ms), shown as "+30 s". */
  stepMs: number;
}

/** Step for the n-th consecutive press (1-based). */
export function seekStepMs(presses: number): number {
  if (presses <= 2) return 10_000;
  if (presses <= 4) return 20_000;
  if (presses <= 7) return 30_000;
  if (presses <= 12) return 60_000;
  return 120_000;
}

export function clampSeek(targetMs: number, durationMs: number): number {
  const end = durationMs > 0 ? Math.max(0, durationMs - 1_000) : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(end, Math.round(targetMs)));
}

/**
 * The preview after one more press. `current` is the running preview (null when not seeking); `positionMs`
 * the playback position to start from.
 */
export function nextSeekPreview(
  current: SeekPreview | null,
  direction: 1 | -1,
  now: number,
  positionMs: number,
  durationMs: number,
): SeekPreview {
  const chained = current !== null && current.direction === direction && now - current.lastPressAt <= SEEK_CHAIN_MS;
  const presses = chained ? current.presses + 1 : 1;
  const base = current !== null ? current.targetMs : positionMs;
  const stepMs = seekStepMs(presses);
  return {
    targetMs: clampSeek(base + direction * stepMs, durationMs),
    direction,
    presses,
    lastPressAt: now,
    stepMs,
  };
}

/** "+1:30" / "−0:20": how far the preview is from the playing position. */
export function formatSeekDelta(targetMs: number, positionMs: number): string {
  const delta = Math.round((targetMs - positionMs) / 1000);
  const sign = delta < 0 ? '−' : '+';
  const abs = Math.abs(delta);
  const minutes = Math.floor(abs / 60);
  const seconds = abs % 60;
  return `${sign}${minutes}:${seconds.toString().padStart(2, '0')}`;
}
