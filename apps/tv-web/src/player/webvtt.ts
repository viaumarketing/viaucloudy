/**
 * Side-loaded subtitles for the TV player. The server converts every text subtitle (SRT, ASS, embedded text
 * streams) to WebVTT (`PlaybackSubtitleTrack.url`) and expects players to show it themselves. TV engines render
 * `<track>` cues small and unstyled (and a cross-origin `<track>` needs a CORS-mode `<video>`), so the app fetches
 * the file, parses it and draws the cues over the video at a 10-foot size. Copied from apps/tv. Pure, unit tested.
 */

export interface Cue {
  startMs: number;
  endMs: number;
  /** Plain text: markup removed, entities decoded, line breaks kept. */
  text: string;
}

const TIMING = /^((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

/** "01:02:03.456" / "02:03.456" / "00:00:01,5" → milliseconds, or null. */
export function parseTimestamp(value: string): number | null {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const [, hours = '0', minutes = '0', seconds = '0', fraction = '0'] = match;
  return (
    Number(hours) * 3_600_000 + Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0'))
  );
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '‎',
  rlm: '‏',
};

/** Cue payload → plain text: drops `<i>`, `<c.yellow>`, `<v Name>`, `<00:01.000>` …, decodes entities. */
export function cueText(payload: string): string {
  return payload
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name[0] === '#') {
        const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      return ENTITIES[name.toLowerCase()] ?? entity;
    })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/** Parses a WebVTT file into cues sorted by start time (NOTE / STYLE / REGION blocks and bad cues are skipped). */
export function parseWebVtt(source: string): Cue[] {
  const blocks = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const cues: Cue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex < 0 || timingIndex > 1) continue; // header, NOTE, STYLE, REGION
    const match = TIMING.exec(lines[timingIndex]!.trim());
    if (!match) continue;
    const startMs = parseTimestamp(match[1]!);
    const endMs = parseTimestamp(match[2]!);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const text = cueText(lines.slice(timingIndex + 1).join('\n'));
    if (text) cues.push({ startMs, endMs, text });
  }
  return cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

/** The text on screen at `positionMs` (overlapping cues stack, in start order), or null. */
export function activeCueText(cues: readonly Cue[], positionMs: number): string | null {
  // Binary search for the first cue starting after the position; every candidate starts before it.
  let low = 0;
  let high = cues.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (cues[mid]!.startMs <= positionMs) low = mid + 1;
    else high = mid;
  }
  const active: string[] = [];
  // Cues are short: look back a bounded number of cues for ones still showing.
  for (let index = low - 1; index >= 0 && index >= low - 32; index -= 1) {
    const cue = cues[index]!;
    if (cue.endMs > positionMs) active.unshift(cue.text);
  }
  return active.length ? active.join('\n') : null;
}
