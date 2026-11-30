import { describe, expect, it } from 'vitest';
import { activeCueText, cueText, parseTimestamp, parseWebVtt } from '../src/player/webvtt';

const VTT = `WEBVTT

NOTE converted by the server

1
00:00:01.000 --> 00:00:03.500 align:center line:90%
<i>Hello</i> there &amp; welcome

00:04.000 --> 00:06.000
<v Haru>Two</v>
lines

00:00:05.000 --> 00:00:07.000
Overlap

broken --> cue
nothing

00:00:09.000 --> 00:00:08.000
ends before it starts
`;

describe('WebVTT subtitles (drawn by the app: expo-video cannot side-load text tracks)', () => {
  it('reads timestamps with and without hours, and SRT commas', () => {
    expect(parseTimestamp('00:00:01.000')).toBe(1000);
    expect(parseTimestamp('01:02:03.5')).toBe(3_723_500);
    expect(parseTimestamp('02:03.250')).toBe(123_250);
    expect(parseTimestamp('00:00:02,040')).toBe(2040);
    expect(parseTimestamp('1:2:3')).toBeNull();
    expect(parseTimestamp('00:61.000')).toBeNull();
  });

  it('parses cues, skips notes, settings, broken and empty cues, strips markup', () => {
    expect(parseWebVtt(VTT)).toEqual([
      { startMs: 1000, endMs: 3500, text: 'Hello there & welcome' },
      { startMs: 4000, endMs: 6000, text: 'Two\nlines' },
      { startMs: 5000, endMs: 7000, text: 'Overlap' },
    ]);
  });

  it('handles a byte order mark and Windows line endings', () => {
    expect(parseWebVtt('﻿WEBVTT\r\n\r\n00:00.000 --> 00:01.000\r\nHi\r\n')).toEqual([
      { startMs: 0, endMs: 1000, text: 'Hi' },
    ]);
  });

  it('shows the cues active at a position (end exclusive), overlapping ones stacked', () => {
    const cues = parseWebVtt(VTT);
    expect(activeCueText(cues, 500)).toBeNull();
    expect(activeCueText(cues, 1000)).toBe('Hello there & welcome');
    expect(activeCueText(cues, 3500)).toBeNull();
    expect(activeCueText(cues, 5500)).toBe('Two\nlines\nOverlap');
    expect(activeCueText(cues, 6500)).toBe('Overlap');
  });

  it('cueText removes tags and decodes entities', () => {
    expect(cueText('<c.yellow>a &lt;b&gt;</c>\n <00:00:01.000>c')).toBe('a <b>\nc');
  });
});
