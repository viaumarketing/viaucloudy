import { ApiError } from '@vyntrix/api-client';
import { mapPlaybackError, playbackErrorFromStopReason, type PlaybackError } from '@vyntrix/app-core';
import { describe, expect, it } from 'vitest';
import { describePlaybackError, isConnectionFailure, retryDelayMs } from './errors';
import { HlsPlaybackError } from './hls';

const ctx = { isKidsProfile: false, backLabel: 'Back to Lanternfall', playerPath: '/watch/t1?episode=e1', online: true };
const kids = { ...ctx, isKidsProfile: true };
const api = (status: number, code: string, details?: unknown) =>
  mapPlaybackError(new ApiError(status, code, code, details));
const labels = (view: ReturnType<typeof describePlaybackError>) => view.actions.map((a) => a.label);

describe('describePlaybackError', () => {
  it('stream limit: who is watching, retry, devices page', () => {
    const view = describePlaybackError(
      api(409, 'stream_limit_reached', {
        maxStreams: 1,
        activeSessions: [{ deviceName: 'Living room TV', profileName: 'Basil', titleName: 'Copperline' }],
      }),
      ctx,
    );
    expect(view.title).toBe('Too many screens are watching');
    expect(view.message).toMatch(/1 screen at a time/);
    expect(view.activeSessions).toEqual([
      { deviceName: 'Living room TV', profileName: 'Basil', titleName: 'Copperline' },
    ]);
    expect(view.actions).toEqual([
      { kind: 'retry', label: 'Try again', primary: true },
      { kind: 'link', label: 'Manage devices', href: '/account/devices', primary: false },
      { kind: 'back', label: 'Back to Lanternfall' },
    ]);
    expect(view.autoRetry).toBe(false);
    // Kids profiles are not sent to the account pages.
    expect(labels(describePlaybackError(api(409, 'stream_limit_reached'), kids))).toEqual([
      'Try again',
      'Back to Lanternfall',
    ]);
  });

  it('no access → the no-access page (grown-ups) or ask a grown-up (kids)', () => {
    const view = describePlaybackError(api(403, 'subscription_required'), ctx);
    expect(view.message).toMatch(/server owner/);
    expect(view.actions[0]).toMatchObject({ kind: 'link', href: '/no-access?notice=access_required' });
    const kid = describePlaybackError(api(403, 'subscription_required'), kids);
    expect(kid.message).toMatch(/grown-up/);
    expect(kid.actions.every((a) => a.kind !== 'link')).toBe(true);
  });

  it('content not in the access level → ask the owner, browse other titles', () => {
    const view = describePlaybackError(api(403, 'content_not_in_plan'), ctx);
    expect(view.message).toMatch(/server owner/);
    expect(view.actions[0]).toMatchObject({ label: 'Browse titles', href: '/browse' });
  });

  it('maturity restricted → switch profile and come back (kids: find something else)', () => {
    expect(describePlaybackError(api(403, 'maturity_restricted'), ctx).actions[0]).toMatchObject({
      label: 'Switch profile',
      href: `/profiles?next=${encodeURIComponent('/watch/t1?episode=e1')}`,
    });
    expect(describePlaybackError(api(403, 'maturity_restricted'), kids).actions).toEqual([
      { kind: 'link', label: 'Find something else', href: '/kids', primary: true },
    ]);
  });

  it('transcode failed → retry; transcoder busy → retries by itself', () => {
    const failed = describePlaybackError(api(500, 'transcode_failed'), ctx);
    expect(failed.title).toBe('We couldn’t prepare this video');
    expect(labels(failed)).toEqual(['Try again', 'Back to Lanternfall']);
    expect(failed.autoRetry).toBe(false);
    expect(describePlaybackError(api(503, 'transcode_limit_reached'), ctx).autoRetry).toBe(true);
  });

  it('stream ended: explains the reason the server gave', () => {
    const admin = describePlaybackError(playbackErrorFromStopReason('killed_by_admin'), ctx);
    expect(admin.message).toMatch(/server owner stopped/);
    expect(labels(admin)).toEqual(['Resume', 'Back to Lanternfall']);
    expect(describePlaybackError(playbackErrorFromStopReason('replaced'), ctx).title).toBe('Playing somewhere else');
    expect(describePlaybackError(playbackErrorFromStopReason('timeout'), ctx).title).toBe('Still watching?');
    const revoked = describePlaybackError(playbackErrorFromStopReason('device_revoked'), ctx);
    expect(revoked.actions).toEqual([{ kind: 'link', label: 'Sign in', href: '/login', primary: true }]);
  });

  it('connection trouble retries by itself with backoff', () => {
    const offline = describePlaybackError(mapPlaybackError(new TypeError('Failed to fetch')), { ...ctx, online: false });
    expect(offline.title).toBe('You’re offline');
    expect(offline.autoRetry).toBe(true);
    const unreachable = describePlaybackError(api(502, 'http_error'), ctx);
    expect(unreachable.title).toBe('Can’t reach the server');
    expect(labels(unreachable)).toEqual(['Retry now', 'Back to Lanternfall']);
  });

  it('player errors: network causes retry by themselves, decode errors offer a retry', () => {
    const player = (cause: unknown): PlaybackError => ({ code: 'player', message: 'x', retryable: true, cause });
    expect(describePlaybackError(player(new HlsPlaybackError('network', 'fragLoadError', 0)), ctx).autoRetry).toBe(true);
    expect(describePlaybackError(player({ code: 2 }), ctx).autoRetry).toBe(true);
    const decode = describePlaybackError(player(new HlsPlaybackError('media', 'bufferAppendError', null)), ctx);
    expect(decode.title).toBe('Playback hit a snag');
    expect(decode.autoRetry).toBe(false);
  });
});

describe('missing titles and episodes', () => {
  it('a malformed id in the address (400) is "not available", not a retryable "something went wrong"', () => {
    const view = describePlaybackError(api(400, 'validation_failed'), ctx);
    expect(view.title).toBe('This title isn’t available');
    expect(labels(view)).toEqual(['Browse titles', 'Back to Lanternfall']);
    expect(view.autoRetry).toBe(false);
    // Other unknown failures still offer a retry.
    expect(labels(describePlaybackError(api(500, 'internal_error'), ctx))).toEqual(['Try again', 'Back to Lanternfall']);
  });

  it('Back is not offered twice when it goes where the primary link goes', () => {
    const view = describePlaybackError(api(404, 'not_found'), { ...ctx, backLabel: 'Back to browsing', backHref: '/browse' });
    expect(labels(view)).toEqual(['Browse titles']);
    expect(labels(describePlaybackError(api(404, 'not_found'), { ...kids, backHref: '/kids' }))).toEqual(['Browse titles']);
    expect(labels(describePlaybackError(api(404, 'not_found'), { ...ctx, backHref: '/search?q=x' }))).toEqual([
      'Browse titles',
      'Back to Lanternfall',
    ]);
  });

  it('an episode that is gone (the show is still here) offers the show', () => {
    const view = describePlaybackError(api(404, 'not_found'), {
      ...ctx,
      missingEpisode: { titleName: 'Kitsune Circuit', showPath: '/watch/t1?from=%2Fbrowse' },
    });
    expect(view.title).toBe('This episode isn’t available');
    expect(view.message).toMatch(/The rest of Kitsune Circuit is still here/);
    expect(view.actions[0]).toEqual({ kind: 'link', label: 'Watch Kitsune Circuit', href: '/watch/t1?from=%2Fbrowse', primary: true });
  });
});

describe('isConnectionFailure', () => {
  const player = (cause: unknown): PlaybackError => ({ code: 'player', message: 'x', retryable: true, cause });
  it('a 410 from the stream is not connection trouble (the session ended)', () => {
    expect(isConnectionFailure(player(new HlsPlaybackError('network', 'fragLoadError', 410)), true)).toBe(false);
  });
  it('any player error while offline is', () => {
    expect(isConnectionFailure(player(new Error('decode')), false)).toBe(true);
    expect(isConnectionFailure(player(new Error('decode')), true)).toBe(false);
  });
});

describe('retryDelayMs', () => {
  it('backs off 2, 4, 8, 16 s, then every 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(retryDelayMs)).toEqual([2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
    expect(retryDelayMs(0)).toBe(2000);
    expect(retryDelayMs(Number.NaN)).toBe(2000);
  });
});
