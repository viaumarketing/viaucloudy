import { execFile } from 'node:child_process';
import { SAFE_INPUT_ARGS } from '../../lib/media-input';
import { findSharedSegment, type SharedSegment } from './fingerprint';

/**
 * Skip-intro / skip-credits markers for an episode, found without anyone typing them in:
 *  1. Named chapters ("Intro", "Opening", "Credits", "Ending" …), which many rips carry.
 *  2. Audio the episode shares with other episodes of its season: the theme song near the start (intro) and the
 *     credits music near the end. See fingerprint.ts.
 */

export interface DetectedMarkers {
  introStartMs: number | null;
  introEndMs: number | null;
  creditsStartMs: number | null;
}

export interface Chapter {
  startSec: number;
  endSec: number;
  title: string;
}

/** Intros are searched in the first part of an episode, credits in the last part. */
export const INTRO_WINDOW = { maxSeconds: 600, maxShare: 0.35 };
export const CREDITS_WINDOW = { maxSeconds: 300, maxShare: 0.25 };
/** A shared segment shorter than this is not an intro / credits (a jingle, a logo sting). */
export const MIN_INTRO_SECONDS = 15;
export const MAX_INTRO_SECONDS = 180;
export const MIN_CREDITS_SECONDS = 15;

const INTRO_CHAPTER = /^(intro|opening|op|opening (credits|titles|theme)|title sequence|main titles?)$/i;
const CREDITS_CHAPTER = /^(credits|end credits|ending( credits)?|ed|outro|closing( credits)?)$/i;

/** ffprobe `-show_chapters` of `file`. */
export function probeChapters(file: string, ffprobePath = 'ffprobe', timeoutMs = 30_000): Promise<Chapter[]> {
  const args = ['-v', 'error', '-hide_banner', ...SAFE_INPUT_ARGS, '-show_chapters', '-of', 'json', file];
  return new Promise((resolve, reject) => {
    execFile(ffprobePath, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      try {
        const parsed = JSON.parse(stdout) as {
          chapters?: Array<{ start_time?: string; end_time?: string; tags?: Record<string, string> }>;
        };
        resolve(
          (parsed.chapters ?? []).map((c) => ({
            startSec: Number(c.start_time ?? 0),
            endSec: Number(c.end_time ?? 0),
            title: (c.tags?.title ?? c.tags?.TITLE ?? '').trim(),
          })),
        );
      } catch (e) {
        reject(e as Error);
      }
    });
  });
}

/** Markers from chapter names; null fields where the file has no such chapter. */
export function markersFromChapters(chapters: readonly Chapter[], durationSec: number): DetectedMarkers {
  const out: DetectedMarkers = { introStartMs: null, introEndMs: null, creditsStartMs: null };
  if (durationSec <= 0) return out;
  const intro = chapters.find(
    (c) =>
      INTRO_CHAPTER.test(c.title) &&
      c.endSec > c.startSec &&
      c.endSec - c.startSec >= 5 &&
      c.endSec - c.startSec <= MAX_INTRO_SECONDS &&
      c.startSec < durationSec * 0.5,
  );
  if (intro) {
    out.introStartMs = Math.round(intro.startSec * 1000);
    out.introEndMs = Math.round(intro.endSec * 1000);
  }
  const credits = chapters.find((c) => CREDITS_CHAPTER.test(c.title) && c.startSec > durationSec * 0.5 && c.startSec < durationSec);
  if (credits) out.creditsStartMs = Math.round(credits.startSec * 1000);
  return sanitize(out, durationSec);
}

export interface WindowedFingerprint {
  /** Where the fingerprinted audio starts in the episode (seconds). */
  offsetSec: number;
  values: Uint32Array;
}

/**
 * Intro of episode `self` from the audio it shares with `others` (its neighbours): the longest plausible shared
 * segment wins. Null when none qualifies.
 */
export function introFromFingerprints(
  self: WindowedFingerprint,
  others: readonly WindowedFingerprint[],
): { startMs: number; endMs: number } | null {
  let best: SharedSegment | null = null;
  for (const other of others) {
    const seg = findSharedSegment(self.values, other.values, MIN_INTRO_SECONDS);
    if (!seg) continue;
    const len = seg.aEnd - seg.aStart;
    if (len > MAX_INTRO_SECONDS) continue;
    if (!best || len > best.aEnd - best.aStart) best = seg;
  }
  if (!best) return null;
  return {
    startMs: Math.round((self.offsetSec + best.aStart) * 1000),
    endMs: Math.round((self.offsetSec + best.aEnd) * 1000),
  };
}

/** Start of the credits of episode `self` from the end-of-episode audio it shares with `others`. */
export function creditsFromFingerprints(self: WindowedFingerprint, others: readonly WindowedFingerprint[]): number | null {
  let earliest: number | null = null;
  for (const other of others) {
    const seg = findSharedSegment(self.values, other.values, MIN_CREDITS_SECONDS);
    if (!seg) continue;
    const start = self.offsetSec + seg.aStart;
    if (earliest === null || start < earliest) earliest = start;
  }
  return earliest === null ? null : Math.round(earliest * 1000);
}

/** The window of an episode searched for the intro / the credits (seconds). */
export function introWindow(durationSec: number): { start: number; length: number } {
  return { start: 0, length: Math.min(INTRO_WINDOW.maxSeconds, durationSec * INTRO_WINDOW.maxShare) };
}
export function creditsWindow(durationSec: number): { start: number; length: number } {
  const length = Math.min(CREDITS_WINDOW.maxSeconds, durationSec * CREDITS_WINDOW.maxShare);
  return { start: Math.max(0, durationSec - length), length };
}

/** Drops markers that would be rejected by the admin rules (intro before credits, all inside the episode). */
export function sanitize(m: DetectedMarkers, durationSec: number): DetectedMarkers {
  const durationMs = durationSec * 1000;
  const out = { ...m };
  if (out.introStartMs !== null && out.introEndMs !== null) {
    out.introStartMs = Math.max(0, out.introStartMs);
    if (out.introEndMs <= out.introStartMs || out.introEndMs >= durationMs) out.introStartMs = out.introEndMs = null;
  } else out.introStartMs = out.introEndMs = null;
  if (out.creditsStartMs !== null && (out.creditsStartMs <= 0 || out.creditsStartMs >= durationMs)) out.creditsStartMs = null;
  if (out.creditsStartMs !== null && out.introEndMs !== null && out.creditsStartMs <= out.introEndMs) out.creditsStartMs = null;
  return out;
}
