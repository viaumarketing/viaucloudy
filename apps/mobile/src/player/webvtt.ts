/**
 * A small WebVTT reader for the subtitles the server converts from SRT / ASS / embedded text tracks
 * (`GET /stream/{session}/subtitles/{track}.vtt`). expo-video cannot side-load external text tracks and the
 * server's HLS streams carry none, so the app draws the cues itself. Pure: unit tested.
 */

export interface Cue {
  startMs: number;
  endMs: number;
  /** Plain text, lines separated by "\n" (markup removed). */
  text: string;
}

const TIMESTAMP = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/;

/** "01:02:03.500" / "02:03.500" (also "," as in SRT) → milliseconds, or null. */
export function parseTimestamp(value: string): number | null {
  const match = TIMESTAMP.exec(value.trim());
  if (!match) return null;
  const [, h, m, s, frac] = match;
  const minutes = Number(m);
  const seconds = Number(s);
  if (minutes > 59 && h !== undefined) return null;
  if (seconds > 59) return null;
  const ms = Number(frac!.padEnd(3, '0'));
  return ((Number(h ?? 0) * 60 + minutes) * 60 + seconds) * 1000 + ms;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&lrm;': '‎',
  '&rlm;': '‏',
};

/** Cue payload → plain text: tags (`<i>`, `<c.yellow>`, `<v Name>`, timestamps) dropped, entities decoded. */
export function cueText(payload: string): string {
  return payload
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|lrm|rlm);/g, (entity) => ENTITIES[entity] ?? entity)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** All cues of a WebVTT document, sorted by start time. Malformed cues are skipped. */
export function parseWebVtt(input: string): Cue[] {
  const lines = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: Cue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const arrow = line.indexOf('-->');
    if (arrow < 0) {
      i++;
      continue;
    }
    const start = parseTimestamp(line.slice(0, arrow));
    // Cue settings ("align:start position:10%") may follow the end time.
    const end = parseTimestamp(
      line
        .slice(arrow + 3)
        .trim()
        .split(/\s+/)[0] ?? '',
    );
    i++;
    const payload: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== '' && !lines[i]!.includes('-->')) {
      payload.push(lines[i]!);
      i++;
    }
    const text = cueText(payload.join('\n'));
    if (start !== null && end !== null && end > start && text)
      cues.push({ startMs: start, endMs: end, text });
  }
  return cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

/** Text of the cues showing at `positionMs` (overlapping cues stack, earliest first). */
export function activeCueText(cues: readonly Cue[], positionMs: number): string | null {
  const lines: string[] = [];
  for (const cue of cues) {
    if (cue.startMs > positionMs) break;
    if (positionMs < cue.endMs) lines.push(cue.text);
  }
  return lines.length ? lines.join('\n') : null;
}
