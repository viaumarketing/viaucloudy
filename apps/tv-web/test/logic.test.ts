import { describe, expect, it } from 'vitest';
import { stageTransform } from '../src/app/Stage';
import { signInErrorMessage } from '../src/features/auth/EmailSignInScreen';
import { visibleRange } from '../src/features/browse/Row';
import { playRequest } from '../src/features/player/PlayerScreen';
import { markdownBlocks, settingsSectionsFor } from '../src/features/settings/SettingsScreen';
import { minutesLeft } from '../src/features/title/TitleScreen';
import { initialSeasonNumber, seasonFromLabel } from '../src/features/title/seasons';
import { followScrollTop } from '../src/focus/ScrollArea';
import { rowOffsetIndex } from '../src/focus/ScrollRow';
import { applyKey, INITIAL_KEYBOARD_STATE, keyboardRows, KEYBOARD_COLUMNS } from '../src/features/keyboard/model';
import { codeCharacters, displayUrl, formatCountdown, languageName, metaLine, seasonsLabel } from '../src/lib/format';
import { parseBakedServer } from '../src/lib/server';
import { checkServerAddress, serverCandidates } from '../src/lib/serverAddress';
import { clampSeek, formatSeekDelta, nextSeekPreview, seekStepMs } from '../src/player/seek';
import { qualityOptions } from '../src/player/quality';
import { isRetryable } from '../src/player/errors';
import { activeCueText, parseWebVtt } from '../src/player/webvtt';
import { ApiError } from '@viaucloudy/api-client';

describe('stage scaling', () => {
  it('fits 1920 × 1080 into the screen, letterboxed and centred', () => {
    expect(stageTransform(1920, 1080)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(stageTransform(1280, 720)).toEqual({ scale: 2 / 3, x: 0, y: 0 });
    expect(stageTransform(3840, 2160).scale).toBe(2);
    const tall = stageTransform(1920, 1200);
    expect(tall.scale).toBe(1);
    expect(tall.y).toBe(60);
    expect(stageTransform(0, 0)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe('rows and scrolling', () => {
  it('renders a window of cards around the focused one', () => {
    expect(visibleRange(0, 20)).toEqual([0, 8]);
    expect(visibleRange(10, 20)).toEqual([8, 18]);
    expect(visibleRange(19, 20)).toEqual([17, 20]);
    expect(visibleRange(0, 3)).toEqual([0, 3]);
  });

  it('keeps the focused item at the left edge, without scrolling past the end or when everything fits', () => {
    const stride = 464; // 440 + 24
    expect(rowOffsetIndex(0, 6, 1680, stride)).toBe(0);
    expect(rowOffsetIndex(2, 6, 1680, stride)).toBe(2);
    expect(rowOffsetIndex(5, 6, 1680, stride)).toBe(3);
    expect(rowOffsetIndex(2, 3, 1680, stride)).toBe(0);
  });

  it('scrolls a focus-driven region just enough to show the focused element', () => {
    const margin = { top: 100, bottom: 100 };
    expect(followScrollTop(0, 1000, 200, 400, margin)).toBe(0);
    expect(followScrollTop(0, 1000, 1000, 1200, margin, 3000)).toBe(300);
    expect(followScrollTop(800, 1000, 600, 700, margin, 3000)).toBe(500);
    expect(followScrollTop(0, 1000, 1900, 2000, margin, 1500)).toBe(500);
  });
});

describe('remote seeking', () => {
  it('accelerates while presses follow each other and resets on a pause or direction change', () => {
    expect([1, 2, 3, 5, 8, 13].map(seekStepMs)).toEqual([10_000, 10_000, 20_000, 30_000, 60_000, 120_000]);
    let preview = nextSeekPreview(null, 1, 0, 60_000, 600_000);
    expect(preview.targetMs).toBe(70_000);
    preview = nextSeekPreview(preview, 1, 300, 60_000, 600_000);
    preview = nextSeekPreview(preview, 1, 600, 60_000, 600_000);
    expect(preview.targetMs).toBe(100_000);
    expect(formatSeekDelta(preview.targetMs, 60_000)).toBe('+0:40');
    const back = nextSeekPreview(preview, -1, 700, 60_000, 600_000);
    expect(back.presses).toBe(1);
    expect(back.targetMs).toBe(90_000);
    const later = nextSeekPreview(back, -1, 5000, 60_000, 600_000);
    expect(later.presses).toBe(1);
    expect(clampSeek(-5, 1000)).toBe(0);
    expect(clampSeek(10_000, 30_000)).toBe(10_000);
    expect(clampSeek(40_000, 30_000)).toBe(29_000);
  });

  it('builds the start request from the address', () => {
    expect(playRequest('t', null, null)).toEqual({ titleId: 't', episodeId: null });
    expect(playRequest('t', 'e', 0)).toEqual({ titleId: 't', episodeId: 'e', startPositionMs: 0, fromBeginning: true });
    expect(playRequest('t', null, 90.5)).toEqual({ titleId: 't', episodeId: null, startPositionMs: 90_500 });
  });
});

describe('player helpers', () => {
  it('offers qualities up to the plan, best first', () => {
    expect(qualityOptions(['480p', '720p', '1080p'], '1080p', '2160p')).toEqual(['1080p', '720p', '480p']);
    expect(qualityOptions(['480p', '720p', '1080p', '2160p'], null, '720p')).toEqual(['720p', '480p']);
  });
  it('parses WebVTT and finds the cue on screen', () => {
    const cues = parseWebVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<i>Hello</i> &amp; bye\n');
    expect(activeCueText(cues, 1500)).toBe('Hello & bye');
    expect(activeCueText(cues, 2500)).toBeNull();
  });
  it('retries what can be retried', () => {
    expect(isRetryable({ code: 'stream_limit_reached', retryable: false })).toBe(true);
    expect(isRetryable({ code: 'maturity_restricted', retryable: false })).toBe(false);
  });
});

describe('on-screen keyboard', () => {
  it('lays out every row to the grid width', () => {
    for (const mode of ['search', 'email', 'password', 'url'] as const) {
      for (const layer of ['letters', 'symbols'] as const) {
        for (const row of keyboardRows(mode, { layer, shift: false }))
          expect(row.reduce((w, k) => w + (k.span ?? 1), 0)).toBeLessThanOrEqual(KEYBOARD_COLUMNS);
      }
    }
  });
  it('types, deletes, clears and switches layers', () => {
    const rows = keyboardRows('search', INITIAL_KEYBOARD_STATE);
    const a = rows[0]![0]!;
    let r = applyKey('', a, INITIAL_KEYBOARD_STATE);
    expect(r.value).toBe('a');
    const del = rows.flat().find((k) => k.action === 'delete')!;
    expect(applyKey('ab', del, INITIAL_KEYBOARD_STATE).value).toBe('a');
    const layer = rows.flat().find((k) => k.action === 'layer')!;
    r = applyKey('a', layer, INITIAL_KEYBOARD_STATE);
    expect(r.state.layer).toBe('symbols');
    const submit = keyboardRows('url', INITIAL_KEYBOARD_STATE).flat().find((k) => k.action === 'submit')!;
    expect(applyKey('x', submit, INITIAL_KEYBOARD_STATE).submit).toBe(true);
  });
});

describe('server address', () => {
  it('tries https then http for bare addresses and strips pasted API paths', () => {
    expect(serverCandidates('nas.local:8080')).toEqual(['https://nas.local:8080', 'http://nas.local:8080']);
    expect(serverCandidates('https://watch.example.com/api/v1/')).toEqual(['https://watch.example.com']);
    expect(() => serverCandidates('ftp://x')).toThrow();
    expect(parseBakedServer('watch.example.com/api/v1')).toBe('https://watch.example.com');
    expect(parseBakedServer('http://192.168.1.20:8080')).toBe('http://192.168.1.20:8080');
    expect(parseBakedServer('')).toBeNull();
    expect(parseBakedServer('ftp://x')).toBeNull();
  });

  it('checks a server with GET /system/info', async () => {
    const info = {
      name: 'Home',
      version: '1.0.0',
      setupRequired: false,
      registrationOpen: false,
      billing: { enabled: false, publishableKey: null, currency: 'usd' },
      metadata: { tmdb: false, tvdb: false },
      publicUrl: 'http://nas.local:8080',
      activationUrl: 'http://nas.local:8080/activate',
    };
    const fetchImpl = async (url: string) => {
      if (url.startsWith('https://')) throw new TypeError('TLS');
      return { ok: true, status: 200, json: async () => info };
    };
    await expect(checkServerAddress('nas.local:8080', fetchImpl)).resolves.toMatchObject({ url: 'http://nas.local:8080' });
    const notOurs = async () => ({ ok: true, status: 200, json: async () => ({ hello: 'world' }) });
    await expect(checkServerAddress('example.com', notOurs)).rejects.toMatchObject({ reason: 'not_viaucloudy' });
  });
});

describe('display helpers', () => {
  it('formats codes, URLs, countdowns and meta lines', () => {
    expect(codeCharacters('bcdf-gh23')).toEqual(['B', 'C', 'D', 'F', '-', 'G', 'H', '2', '3']);
    expect(displayUrl('https://watch.example.com/activate/')).toBe('watch.example.com/activate');
    expect(formatCountdown(61_000)).toBe('1:01');
    expect(formatCountdown(-5)).toBe('0:00');
    expect(metaLine([2021, null, 'PG', '', false, '1h 52m'])).toBe('2021 · PG · 1h 52m');
    expect(seasonsLabel(1)).toBe('1 season');
    expect(seasonsLabel(3)).toBe('3 seasons');
    expect(seasonsLabel(null)).toBeNull();
    expect(languageName('en')).toBe('English');
    expect(languageName(null)).toBe('Unknown');
    expect(minutesLeft(30 * 60_000, 112)).toBe('82 min left');
  });

  it('opens the title page on the season Play continues', () => {
    expect(seasonFromLabel('Resume S2:E3')).toBe(2);
    expect(seasonFromLabel('Play')).toBeNull();
    const seasons = [0, 1, 2].map((n) => ({ id: `s${n}`, seasonNumber: n, name: `S${n}`, episodeCount: 3, airDate: null, poster: null }));
    expect(initialSeasonNumber({ seasons, playTarget: { titleId: 't', episodeId: 'e', positionMs: 0, label: 'Resume S2:E1' } })).toBe(2);
    expect(initialSeasonNumber({ seasons, playTarget: null })).toBe(1);
  });

  it('explains sign-in failures', () => {
    expect(signInErrorMessage(new ApiError(401, 'invalid_credentials', 'x'))).toMatch(/don’t match/);
    expect(signInErrorMessage(new ApiError(429, 'rate_limited', 'HTTP 429'))).toMatch(/Too many attempts/);
    // The server's reason, with the wait from Retry-After.
    expect(
      signInErrorMessage(
        new ApiError(429, 'rate_limited', 'Too many failed sign-in attempts. Try again later.', { retryAfterSeconds: 300 }),
      ),
    ).toBe('Too many failed sign-in attempts. Try again in 5 minutes.');
    expect(signInErrorMessage(new TypeError('Failed to fetch'))).toMatch(/Can’t reach/);
  });

  it('renders the operator’s Markdown as plain blocks', () => {
    expect(markdownBlocks('# Terms\nIntro\n\nSee [our site](https://x.example).\n\n- one\n- **two**')).toEqual([
      { kind: 'h', text: 'Terms' },
      { kind: 'p', text: 'Intro' },
      { kind: 'p', text: 'See our site (https://x.example).' },
      { kind: 'li', text: 'one' },
      { kind: 'li', text: 'two' },
    ]);
  });

  it('shows Kids profiles Profile and About settings only', () => {
    expect(settingsSectionsFor(true).map((s) => s.id)).toEqual(['profile', 'about']);
    expect(settingsSectionsFor(false).map((s) => s.id)).toEqual(['profile', 'account', 'tv', 'about']);
  });
});
