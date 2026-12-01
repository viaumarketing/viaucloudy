import { spawn } from 'node:child_process';
import { SAFE_INPUT_ARGS } from '../../lib/media-input';

/**
 * Audio fingerprints (Chromaprint, through ffmpeg's `chromaprint` muxer) and the search for the audio two episodes
 * share — the theme song of an intro, or the music of the end credits.
 *
 * A raw Chromaprint fingerprint is one 32-bit value per ~0.124 s of audio (4096-sample frames at 11 025 Hz with a
 * 2/3 overlap). Two recordings of the same music give values that differ in only a few bits; unrelated audio
 * differs in about half of them.
 */

/** Seconds of audio per fingerprint value. */
export const FP_SECONDS_PER_ITEM = 4096 / 3 / 11_025;

/** Values whose Hamming distance is at most this count as the same audio. */
const MAX_BIT_DIFF = 6;
/** Inside a match, up to this many seconds of mismatching values are tolerated (a cut, a sound effect). */
const MAX_GAP_SECONDS = 3.5;
/** Alignments tried, best first (by the number of identical values at that offset). */
const MAX_CANDIDATE_OFFSETS = 8;

export interface SharedSegment {
  /** Start / end of the shared audio in the first fingerprint (seconds from the start of that window). */
  aStart: number;
  aEnd: number;
  /** The same segment in the second fingerprint. */
  bStart: number;
  bEnd: number;
}

/**
 * Fingerprints `durationSec` of `file`'s audio starting at `startSec`. Resolves an empty array for files without
 * audio. Runs ffmpeg with the same input whitelist as everything else that opens media files.
 */
export function fingerprint(
  file: string,
  startSec: number,
  durationSec: number,
  opts: { ffmpegPath?: string; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Uint32Array> {
  const args = [
    '-v', 'error', '-hide_banner', '-nostdin',
    ...SAFE_INPUT_ARGS,
    ...(startSec > 0 ? ['-ss', startSec.toFixed(3)] : []),
    '-i', file,
    '-t', durationSec.toFixed(3),
    '-map', '0:a:0?', '-vn', '-sn', '-dn',
    '-ac', '1',
    '-f', 'chromaprint', '-fp_format', 'raw', '-',
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(opts.ffmpegPath ?? 'ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'], signal: opts.signal });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => {
      if (stderr.length < 4000) stderr += c.toString();
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 120_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const out = Buffer.concat(chunks);
      if (code !== 0) {
        // No audio stream: ffmpeg fails with "Output file does not contain any stream".
        if (/does not contain any stream|matches no streams/i.test(stderr)) return resolve(new Uint32Array(0));
        return reject(new Error(`ffmpeg fingerprint failed (${code}): ${stderr.trim().slice(-500)}`));
      }
      const values = new Uint32Array(Math.floor(out.length / 4));
      for (let i = 0; i < values.length; i++) values[i] = out.readUInt32LE(i * 4);
      resolve(values);
    });
  });
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * The longest stretch of audio `a` and `b` have in common (at least `minSeconds` long), or null.
 *
 * Candidate alignments come from values that occur in both fingerprints (identical 32-bit values are rare by
 * chance); for each, the overlap is walked and the longest run of near-identical values is kept, allowing short
 * gaps so a sound effect over the theme does not split it.
 */
export function findSharedSegment(a: Uint32Array, b: Uint32Array, minSeconds: number): SharedSegment | null {
  if (a.length === 0 || b.length === 0) return null;
  const positions = new Map<number, number[]>();
  for (let j = 0; j < b.length; j++) {
    const list = positions.get(b[j]!);
    if (list) {
      if (list.length < 16) list.push(j);
    } else positions.set(b[j]!, [j]);
  }
  const votes = new Map<number, number>();
  for (let i = 0; i < a.length; i++) {
    const list = positions.get(a[i]!);
    if (!list) continue;
    for (const j of list) votes.set(i - j, (votes.get(i - j) ?? 0) + 1);
  }
  const offsets = [...votes.entries()]
    .filter(([, n]) => n >= 2)
    .sort((x, y) => y[1] - x[1])
    .slice(0, MAX_CANDIDATE_OFFSETS)
    .map(([offset]) => offset);

  const maxGap = Math.round(MAX_GAP_SECONDS / FP_SECONDS_PER_ITEM);
  const minItems = Math.ceil(minSeconds / FP_SECONDS_PER_ITEM);
  let best: { start: number; end: number; offset: number } | null = null;
  for (const offset of offsets) {
    // Overlap: i in a, j = i - offset in b.
    const from = Math.max(0, offset);
    const to = Math.min(a.length, b.length + offset);
    let runStart = -1;
    let lastMatch = -1;
    const close = () => {
      if (runStart < 0) return;
      const len = lastMatch - runStart + 1;
      if (len >= minItems && (!best || len > best.end - best.start)) best = { start: runStart, end: lastMatch + 1, offset };
    };
    for (let i = from; i < to; i++) {
      const same = popcount((a[i]! ^ b[i - offset]!) >>> 0) <= MAX_BIT_DIFF;
      if (same) {
        if (runStart < 0 || i - lastMatch > maxGap) {
          close();
          runStart = i;
        }
        lastMatch = i;
      }
    }
    close();
  }
  if (!best) return null;
  const { start, end, offset } = best as { start: number; end: number; offset: number };
  return {
    aStart: start * FP_SECONDS_PER_ITEM,
    aEnd: end * FP_SECONDS_PER_ITEM,
    bStart: (start - offset) * FP_SECONDS_PER_ITEM,
    bEnd: (end - offset) * FP_SECONDS_PER_ITEM,
  };
}
