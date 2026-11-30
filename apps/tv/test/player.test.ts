import { describe, expect, it } from 'vitest';
import { isRetryable } from '../src/player/errors';
import { qualityOptions } from '../src/player/quality';
import { activeCueText, cueText, parseTimestamp, parseWebVtt } from '../src/player/webvtt';
import { ringFrame } from '../src/tv/ring';

describe('side-loaded subtitles (WebVTT)', () => {
  const vtt = [
    'WEBVTT',
    '',
    'NOTE converted from SRT by the server',
    '',
    'STYLE',
    '::cue { color: yellow }',
    '',
    '1',
    '00:00:01.000 --> 00:00:03.500 align:start position:10%',
    '<i>Did you hear that?</i>',
    '',
    '00:00:03.000 --> 00:00:05.000',
    '<v Maple>Keep the light on</v>',
    'until I get back &amp; wait.',
    '',
    '01:00:00.000 --> 01:00:02,5',
    'An hour in',
    '',
    '00:00:09.000 --> 00:00:08.000',
    'backwards: dropped',
  ].join('\r\n');

  it('parses cues, skipping the header, NOTE / STYLE blocks and broken cues', () => {
    const cues = parseWebVtt(vtt);
    expect(cues).toEqual([
      { startMs: 1000, endMs: 3500, text: 'Did you hear that?' },
      { startMs: 3000, endMs: 5000, text: 'Keep the light on\nuntil I get back & wait.' },
      { startMs: 3_600_000, endMs: 3_602_500, text: 'An hour in' },
    ]);
  });

  it('reads hours-optional timestamps with . or ,', () => {
    expect(parseTimestamp('00:01.5')).toBe(1500);
    expect(parseTimestamp('1:02:03.004')).toBe(3_723_004);
    expect(parseTimestamp('nope')).toBeNull();
  });

  it('strips markup and decodes entities', () => {
    expect(cueText('<c.yellow>Hi</c> &lt;3 &#x2764; &#9733;&nbsp;!')).toBe('Hi <3 ❤ ★ !');
  });

  it('finds the text on screen, stacking overlapping cues', () => {
    const cues = parseWebVtt(vtt);
    expect(activeCueText(cues, 500)).toBeNull();
    expect(activeCueText(cues, 1000)).toBe('Did you hear that?');
    expect(activeCueText(cues, 3200)).toBe('Did you hear that?\nKeep the light on\nuntil I get back & wait.');
    expect(activeCueText(cues, 5000)).toBeNull();
    expect(activeCueText(cues, 3_601_000)).toBe('An hour in');
    expect(activeCueText([], 1000)).toBeNull();
  });
});

describe('quality panel', () => {
  it('offers the title’s qualities up to the plan, best first', () => {
    expect(qualityOptions(['480p', '1080p', '720p', '2160p'], '1080p', '1080p')).toEqual(['1080p', '720p', '480p']);
    // An SD title on a 4K plan offers SD only, never "4K".
    expect(qualityOptions(['480p'], '480p', '2160p')).toEqual(['480p']);
  });

  it('falls back to the quality playing when the title’s are unknown', () => {
    expect(qualityOptions([], '720p', '2160p')).toEqual(['720p']);
    expect(qualityOptions([], null, null)).toEqual([]);
  });
});

describe('playback errors', () => {
  it('offers Try again for screens in use (stop another screen, then retry) and retryable errors only', () => {
    expect(isRetryable({ code: 'stream_limit_reached', retryable: false })).toBe(true);
    expect(isRetryable({ code: 'network', retryable: true })).toBe(true);
    expect(isRetryable({ code: 'subscription_required', retryable: false })).toBe(false);
  });
});

describe('focus ring', () => {
  it('surrounds the content box (outside it, so clipping content never hides the ring)', () => {
    expect(ringFrame({ x: 0, y: 10, width: 312, height: 176 }, 4)).toEqual({ left: -6, top: 4, width: 324, height: 188 });
  });
});
