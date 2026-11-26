import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ErrorCodes } from '@viaucloudy/contracts';
import { AppError, errors } from '../../lib/errors';
import { buildSubtitleExtractArgs } from './ffmpeg-args';
import { runTool, Semaphore } from './process';

/**
 * Subtitles → WebVTT. Sidecar SRT / ASS / SSA / VTT files are parsed in-process (encoding detection, ASS
 * override tags, malformed SRT); embedded text streams (subrip, ass, mov_text, webvtt ...) are extracted with
 * ffmpeg. Results are cached under TRANSCODE_DIR/subs/<mediaFileId>/ keyed by the source mtime.
 */

export interface VttCue {
  start: number; // ms
  end: number; // ms
  text: string;
}

// ------------------------------------------------------------------------------------------------------------
// Text decoding
// ------------------------------------------------------------------------------------------------------------

/** Decodes subtitle bytes: BOM (UTF-8 / UTF-16), then strict UTF-8, falling back to Windows-1252. */
export function decodeSubtitleText(buf: Uint8Array): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

// ------------------------------------------------------------------------------------------------------------
// Formatting
// ------------------------------------------------------------------------------------------------------------

export function formatVttTime(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const f = t % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
}

const ALLOWED_TAG = /^<\/?(?:i|b|u)>$/i;

/** Makes cue text WebVTT-safe: keeps <i>/<b>/<u>, drops other markup, escapes stray "<" and "&". */
export function sanitizeCueText(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '') // ASS override blocks that leak into SRT ({\an8})
    .replace(/<[^>]*>/g, (tag) => (ALLOWED_TAG.test(tag) ? tag.toLowerCase() : ''))
    .replace(/&(?!(?:amp|lt|gt|nbsp|lrm|rlm);)/g, '&amp;')
    .replace(/<(?!\/?[ibu]>)/gi, '&lt;')
    .replace(/-->/g, '→')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, i, all) => l !== '' || (i > 0 && i < all.length - 1))
    .join('\n')
    .trim();
}

export function cuesToVtt(cues: readonly VttCue[]): string {
  const body = [...cues]
    .filter((c) => c.text && c.end > c.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((c) => `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${c.text}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}${body ? '\n' : ''}`;
}

// ------------------------------------------------------------------------------------------------------------
// SRT
// ------------------------------------------------------------------------------------------------------------

/** "01:02:03,456", "1:02:03.4", "02:03,456" (no hours) → ms. */
function parseClock(raw: string): number | null {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[,.:](\d{1,3}))?$/.exec(raw.trim());
  if (!m) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + frac;
}

const SRT_TIMING = /^\s*([\d:.,]+)\s*-+>\s*([\d:.,]+)/;

/** Tolerant SRT parser: missing/garbled indexes, extra blank lines, CRLF, position suffixes ("X1:..."). */
export function parseSrt(input: string): VttCue[] {
  const lines = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: VttCue[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = SRT_TIMING.exec(lines[i]!);
    if (!m) {
      i++;
      continue;
    }
    const start = parseClock(m[1]!);
    const end = parseClock(m[2]!);
    i++;
    const text: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== '') {
      // A timing line without a blank separator starts the next cue (drop its preceding index line).
      if (SRT_TIMING.test(lines[i]!)) {
        if (text.length && /^\d+$/.test(text[text.length - 1]!.trim())) text.pop();
        break;
      }
      text.push(lines[i]!);
      i++;
    }
    // A bare number right before the next cue's timing is that cue's index, not text.
    if (i < lines.length && lines[i]!.trim() === '' && text.length > 1 && /^\d+$/.test(text[text.length - 1]!.trim())) {
      const next = lines.slice(i).find((l) => l.trim() !== '');
      if (next !== undefined && SRT_TIMING.test(next)) text.pop();
    }
    if (start === null || end === null) continue;
    const cueText = sanitizeCueText(text.join('\n'));
    if (cueText) cues.push({ start, end, text: cueText });
  }
  return cues;
}

// ------------------------------------------------------------------------------------------------------------
// ASS / SSA
// ------------------------------------------------------------------------------------------------------------

/** "0:01:02.34" (centiseconds) → ms. */
function parseAssClock(raw: string): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(raw.trim());
  if (!m) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + frac;
}

/** Converts ASS dialogue text: line breaks, italics/bold overrides → tags, other override blocks dropped. */
export function assTextToVtt(text: string): string {
  let out = '';
  let italic = false;
  let bold = false;
  for (const part of text.split(/(\{[^}]*\})/)) {
    if (part.startsWith('{') && part.endsWith('}')) {
      const tags = part.slice(1, -1);
      for (const m of tags.matchAll(/\\([ib])(\d)?(?![a-z])/g)) {
        const on = m[2] !== '0';
        if (m[1] === 'i' && on !== italic) {
          out += on ? '<i>' : '</i>';
          italic = on;
        }
        if (m[1] === 'b' && on !== bold) {
          out += on ? '<b>' : '</b>';
          bold = on;
        }
      }
      continue;
    }
    out += part.replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
  }
  if (bold) out += '</b>';
  if (italic) out += '</i>';
  return sanitizeCueText(out);
}

export function parseAss(input: string): VttCue[] {
  const lines = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  let inEvents = false;
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  const cues: VttCue[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;
    if (/^format\s*:/i.test(line)) {
      format = line.replace(/^format\s*:/i, '').split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue\s*:/i.test(line)) continue;
    const fields: string[] = [];
    let rest = line.replace(/^dialogue\s*:\s*/i, '');
    for (let i = 0; i < format.length - 1; i++) {
      const comma = rest.indexOf(',');
      if (comma < 0) break;
      fields.push(rest.slice(0, comma));
      rest = rest.slice(comma + 1);
    }
    fields.push(rest);
    const get = (name: string) => fields[format.indexOf(name)];
    const start = parseAssClock(get('start') ?? '');
    const end = parseAssClock(get('end') ?? '');
    const text = assTextToVtt(get('text') ?? '');
    if (start !== null && end !== null && text) cues.push({ start, end, text });
  }
  return cues;
}

/** Normalises an existing WebVTT file (line endings, BOM); files that are really SRT are converted. */
export function normalizeVtt(input: string): string {
  const text = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(text)) return text.endsWith('\n') ? text : `${text}\n`;
  return cuesToVtt(parseSrt(text));
}

/** Converts a sidecar subtitle file's content by format (srt, ass, ssa, vtt). */
export function convertSidecar(format: string, bytes: Uint8Array): string {
  const text = decodeSubtitleText(bytes);
  switch (format.toLowerCase()) {
    case 'ass':
    case 'ssa':
      return cuesToVtt(parseAss(text));
    case 'vtt':
    case 'webvtt':
      return normalizeVtt(text);
    default:
      // srt and unknown text formats: the tolerant SRT parser
      return cuesToVtt(parseSrt(text));
  }
}

// ------------------------------------------------------------------------------------------------------------
// Cached converter
// ------------------------------------------------------------------------------------------------------------

export type SubtitleSource =
  | { kind: 'embedded'; mediaFileId: string; mediaPath: string; mediaMtimeMs: number; streamIndex: number }
  | { kind: 'external'; mediaFileId: string; id: string; path: string; format: string };

/** Sidecar subtitle files are read into memory to convert them; real ones are well below 1 MB. */
export const MAX_SIDECAR_BYTES = 20 * 1024 * 1024;

export class SubtitleConverter {
  private inflight = new Map<string, Promise<string>>();
  /** Embedded extraction demuxes the whole media file: bound how many run at once (requests queue up). */
  private readonly extractions: Semaphore;

  constructor(private readonly opts: { ffmpegPath: string; cacheDir: string; maxConcurrentExtractions?: number }) {
    this.extractions = new Semaphore(opts.maxConcurrentExtractions ?? 2);
  }

  /**
   * Path of the cached WebVTT file for a track (converted on first use). Throws AppError: 404 when the sidecar
   * file is gone, 415 when it is implausibly large, 500 `transcode_failed` when conversion fails.
   */
  async getVttPath(src: SubtitleSource): Promise<string> {
    const dir = path.join(this.opts.cacheDir, src.mediaFileId);
    let file: string;
    if (src.kind === 'embedded') {
      file = path.join(dir, `e${src.streamIndex}-${Math.round(src.mediaMtimeMs)}.vtt`);
    } else {
      const st = await stat(src.path).catch(() => null);
      if (!st?.isFile()) throw errors.notFound('Subtitle file');
      if (st.size > MAX_SIDECAR_BYTES) throw new AppError(415, ErrorCodes.unsupportedMedia, 'The subtitle file is too large to convert');
      file = path.join(dir, `x-${src.id}-${Math.round(st.mtimeMs)}.vtt`);
    }
    try {
      await stat(file);
      return file;
    } catch {
      /* convert below */
    }
    let p = this.inflight.get(file);
    if (!p) {
      p = this.convert(src, dir, file).finally(() => this.inflight.delete(file));
      this.inflight.set(file, p);
    }
    return p;
  }

  private async convert(src: SubtitleSource, dir: string, file: string): Promise<string> {
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      if (src.kind === 'external') {
        await writeFile(tmp, convertSidecar(src.format, await readFile(src.path)));
      } else {
        await this.extractions.run(() =>
          runTool(this.opts.ffmpegPath, buildSubtitleExtractArgs(src.mediaPath, src.streamIndex, tmp), { timeoutMs: 10 * 60_000 }),
        );
        // ffmpeg's webvtt muxer output is already valid; normalise line endings only.
        await writeFile(tmp, normalizeVtt(await readFile(tmp, 'utf8')));
      }
      await rename(tmp, file);
      return file;
    } catch (err) {
      await rm(tmp, { force: true });
      // The error handler logs 5xx AppErrors with their cause; the client only learns that conversion failed.
      throw Object.assign(new AppError(500, ErrorCodes.transcodeFailed, 'The subtitles could not be converted'), { cause: err });
    }
  }
}
