import { mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSampleVideo } from '../../../test/media';
import {
  assTextToVtt,
  convertSidecar,
  cuesToVtt,
  decodeSubtitleText,
  formatVttTime,
  normalizeVtt,
  parseAss,
  parseSrt,
  sanitizeCueText,
  MAX_SIDECAR_BYTES,
  SubtitleConverter,
} from './subtitles';
import { Semaphore } from './process';

describe('subtitle conversion', () => {
  it('parses well-formed SRT into WebVTT', () => {
    const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello <i>world</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nLine one\r\nLine two\r\n';
    expect(cuesToVtt(parseSrt(srt))).toBe(
      'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello <i>world</i>\n\n00:00:03.000 --> 00:00:04.000\nLine one\nLine two\n',
    );
  });

  it('tolerates malformed SRT: BOM, missing blank lines, missing indexes, short clocks, positions, markup', () => {
    const srt = [
      '﻿1',
      '00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:10 Y2:20',
      '{\\an8}<font color="#ffff00">Top</font> & more',
      '2',
      '00:03,5 --> 00:04,25',
      'No blank line before me',
      '',
      '',
      '00:00:05.000 --> 00:00:06.000',
      'No index --> arrow',
      '',
      '4',
      'garbage --> timing',
      'skipped',
    ].join('\n');
    const cues = parseSrt(srt);
    expect(cues).toEqual([
      { start: 1000, end: 2000, text: 'Top &amp; more' },
      { start: 3500, end: 4250, text: 'No blank line before me' },
      { start: 5000, end: 6000, text: 'No index → arrow' },
    ]);
  });

  it('sanitises cue text for WebVTT', () => {
    expect(sanitizeCueText('<b>Bold</b> <u>u</u> <span>x</span> a < b &amp; c & d')).toBe('<b>Bold</b> <u>u</u> x a &lt; b &amp; c &amp; d');
    expect(formatVttTime(3_723_456)).toBe('01:02:03.456');
    expect(formatVttTime(-5)).toBe('00:00:00.000');
  });

  it('parses ASS/SSA events (custom Format order, commas in text, overrides, italics)', () => {
    const ass = [
      '[Script Info]',
      'Title: test',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname',
      'Style: Default,Arial',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:05.00,0:00:06.50,Default,,0,0,0,,Second, with comma',
      'Dialogue: 0,0:00:01.20,0:00:02.00,Default,,0,0,0,,{\\pos(10,10)}{\\i1}First{\\i0}\\Nline two',
      'Comment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,not shown',
    ].join('\n');
    expect(parseAss(ass)).toEqual([
      { start: 5000, end: 6500, text: 'Second, with comma' },
      { start: 1200, end: 2000, text: '<i>First</i>\nline two' },
    ]);
    expect(assTextToVtt('{\\b1}Bold')).toBe('<b>Bold</b>');
    // cues are sorted by start time in the VTT output
    expect(cuesToVtt(parseAss(ass)).indexOf('00:00:01.200')).toBeLessThan(cuesToVtt(parseAss(ass)).indexOf('00:00:05.000'));
  });

  it('decodes BOM / UTF-16 / Windows-1252 subtitle files', () => {
    expect(decodeSubtitleText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeSubtitleText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0xe9, 0x00]))).toBe('hé');
    expect(decodeSubtitleText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café'); // latin-1 é
    expect(decodeSubtitleText(Buffer.from('café', 'utf8'))).toBe('café');
  });

  it('passes WebVTT through and converts "VTT" files that are really SRT', () => {
    expect(normalizeVtt('WEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\nHi')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n');
    expect(normalizeVtt('1\n00:00:01,000 --> 00:00:02,000\nHi\n')).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n');
    expect(convertSidecar('srt', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHi\n'))).toContain('00:00:01.000 --> 00:00:02.000');
  });

  it('extracts embedded text subtitles with ffmpeg and caches them (mkv subrip + mp4 mov_text)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vc-subs-'));
    const mkv = await createSampleVideo(path.join(dir, 'a.mkv'), { durationSec: 4, width: 160, height: 90, subtitleLanguages: ['eng'] });
    const mp4 = await createSampleVideo(path.join(dir, 'b.mp4'), { durationSec: 4, width: 160, height: 90, subtitleLanguages: ['spa'] });
    const conv = new SubtitleConverter({ ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg', cacheDir: path.join(dir, 'subs') });
    for (const [file, id, lang] of [[mkv, 'm1', 'eng'], [mp4, 'm2', 'spa']] as const) {
      const mtime = (await stat(file)).mtimeMs;
      const src = { kind: 'embedded' as const, mediaFileId: id, mediaPath: file, mediaMtimeMs: mtime, streamIndex: 2 };
      const [a, b] = await Promise.all([conv.getVttPath(src), conv.getVttPath(src)]);
      expect(a).toBe(b);
      expect(a).toContain(path.join(dir, 'subs', id));
      const vtt = await readFile(a, 'utf8');
      expect(vtt.startsWith('WEBVTT')).toBe(true);
      // Timestamps are on the normalised timeline (file start_time = -0.023s AAC priming → +23ms), like HLS.
      const first = /(\d\d):(\d\d)\.(\d{3}) --> /.exec(vtt)!;
      expect(Number(first[1]) * 60 + Number(first[2]) + Number(first[3]) / 1000).toBeLessThan(0.05);
      expect(vtt).toContain(`[${lang}] Line 1`);
    }
  });

  it('converts sidecar files once per mtime', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vc-subs-'));
    const srt = path.join(dir, 'movie.en.srt');
    await writeFile(srt, '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
    const conv = new SubtitleConverter({ ffmpegPath: 'ffmpeg', cacheDir: path.join(dir, 'subs') });
    const first = await conv.getVttPath({ kind: 'external', mediaFileId: 'm', id: 'x1', path: srt, format: 'srt' });
    expect(await readFile(first, 'utf8')).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n');
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(srt, '1\n00:00:01,000 --> 00:00:02,000\nChanged\n');
    const second = await conv.getVttPath({ kind: 'external', mediaFileId: 'm', id: 'x1', path: srt, format: 'srt' });
    expect(second).not.toBe(first);
    expect(await readFile(second, 'utf8')).toContain('Changed');
  });

  it('missing sidecar → 404, oversized sidecar → 415, broken embedded extraction → 500 transcode_failed', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vc-subs-'));
    const conv = new SubtitleConverter({ ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg', cacheDir: path.join(dir, 'subs') });
    const srt = path.join(dir, 'gone.srt');
    await expect(conv.getVttPath({ kind: 'external', mediaFileId: 'm', id: 'x', path: srt, format: 'srt' })).rejects.toMatchObject({ statusCode: 404 });
    const huge = path.join(dir, 'huge.srt');
    await writeFile(huge, '');
    await truncate(huge, MAX_SIDECAR_BYTES + 1); // sparse file: no real disk use
    await expect(conv.getVttPath({ kind: 'external', mediaFileId: 'm', id: 'y', path: huge, format: 'srt' })).rejects.toMatchObject({
      statusCode: 415,
      code: 'unsupported_media',
    });
    await rm(huge);
    const notVideo = path.join(dir, 'not-a-video.mkv');
    await writeFile(notVideo, 'garbage');
    await expect(
      conv.getVttPath({ kind: 'embedded', mediaFileId: 'm', mediaPath: notVideo, mediaMtimeMs: 1, streamIndex: 2 }),
    ).rejects.toMatchObject({ statusCode: 500, code: 'transcode_failed' });
  });
});

describe('Semaphore', () => {
  it('never runs more than `limit` tasks, hands slots over in FIFO order and frees them on failure', async () => {
    const sem = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const task = (n: number, fail = false) =>
      sem.run(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 10));
        running--;
        order.push(n);
        if (fail) throw new Error(`task ${n}`);
        return n;
      });
    const results = await Promise.allSettled([task(1), task(2, true), task(3), task(4), task(5)]);
    expect(peak).toBe(2);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
    expect(order.slice(0, 2).sort()).toEqual([1, 2]);
    expect(sem.running).toBe(0);
  });
});
