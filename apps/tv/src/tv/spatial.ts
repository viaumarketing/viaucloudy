/**
 * Directional focus search in plain geometry — the rule the Android focus finder uses (candidates in the
 * direction of travel, those overlapping the "beam" of the current element first, then the smallest weighted
 * distance 13·major² + minor²). The native TV focus engines do this themselves; the browser preview of the TV
 * app runs it on arrow keys (tv/engine.web.ts). Pure, unit tested.
 */

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Candidate<T> {
  id: T;
  rect: Rect;
}

const right = (r: Rect) => r.left + r.width;
const bottom = (r: Rect) => r.top + r.height;
const centerX = (r: Rect) => r.left + r.width / 2;
const centerY = (r: Rect) => r.top + r.height / 2;

/** Is `rect` somewhere in `direction` of `from` (its leading edge past `from`'s centre)? */
export function isInDirection(from: Rect, rect: Rect, direction: Direction): boolean {
  switch (direction) {
    case 'left':
      return centerX(rect) < centerX(from) && rect.left < from.left;
    case 'right':
      return centerX(rect) > centerX(from) && right(rect) > right(from);
    case 'up':
      return centerY(rect) < centerY(from) && rect.top < from.top;
    case 'down':
      return centerY(rect) > centerY(from) && bottom(rect) > bottom(from);
  }
}

/** Does `rect` overlap the band `from` sweeps when it moves in `direction`? */
export function isInBeam(from: Rect, rect: Rect, direction: Direction): boolean {
  if (direction === 'left' || direction === 'right') return rect.top < bottom(from) && bottom(rect) > from.top;
  return rect.left < right(from) && right(rect) > from.left;
}

/** Gap along the direction of travel (0 when the rectangles overlap on that axis). */
export function majorAxisDistance(from: Rect, rect: Rect, direction: Direction): number {
  switch (direction) {
    case 'left':
      return Math.max(0, from.left - right(rect));
    case 'right':
      return Math.max(0, rect.left - right(from));
    case 'up':
      return Math.max(0, from.top - bottom(rect));
    case 'down':
      return Math.max(0, rect.top - bottom(from));
  }
}

/** Misalignment across the direction of travel (centre to centre). */
export function minorAxisDistance(from: Rect, rect: Rect, direction: Direction): number {
  return direction === 'left' || direction === 'right'
    ? Math.abs(centerY(from) - centerY(rect))
    : Math.abs(centerX(from) - centerX(rect));
}

export function score(from: Rect, rect: Rect, direction: Direction): number {
  const major = majorAxisDistance(from, rect, direction);
  const minor = minorAxisDistance(from, rect, direction);
  return 13 * major * major + minor * minor;
}

/** The candidate focus should move to from `from` when the viewer presses `direction`, or null. */
export function findNextFocus<T>(from: Rect, candidates: readonly Candidate<T>[], direction: Direction): T | null {
  let best: { id: T; inBeam: boolean; score: number } | null = null;
  for (const candidate of candidates) {
    const { rect } = candidate;
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (!isInDirection(from, rect, direction)) continue;
    const inBeam = isInBeam(from, rect, direction);
    const value = score(from, rect, direction);
    if (
      !best ||
      (inBeam && !best.inBeam) ||
      (inBeam === best.inBeam && value < best.score)
    ) {
      best = { id: candidate.id, inBeam, score: value };
    }
  }
  return best?.id ?? null;
}

/** Arrow / D-pad key names → directions (browser `KeyboardEvent.key`). */
export function directionForKey(key: string): Direction | null {
  switch (key) {
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    default:
      return null;
  }
}
