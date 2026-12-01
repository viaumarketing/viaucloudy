import { describe, expect, it } from 'vitest';
import { episodeComingLabel, newSeasonLabel, seasonComingLabel, titlePlayState } from '../src/features/title/comingSoon';
import { episodeFocusTargetId } from '../src/features/title/seasons';
import { comingSoonMessage, isRetryable } from '../src/player/errors';

// Local times, so the expected day does not depend on the time zone the tests run in.
const NOW = new Date(2026, 11, 1, 10, 0).getTime();
const DEC_12 = new Date(2026, 11, 12, 18, 0).toISOString();
const target = { titleId: 't', episodeId: 'e', positionMs: 0, label: 'Play S1:E1' };

describe('title page: Play / coming soon', () => {
  it('a scheduled title shows its release date (a label, not a button) where Play would be', () => {
    expect(titlePlayState({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: null } }, NOW)).toEqual({
      kind: 'coming',
      label: 'Coming December 12',
    });
  });

  it('nothing playable yet with a scheduled season also shows the date instead of Play', () => {
    expect(titlePlayState({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: 1 } }, NOW)).toEqual({
      kind: 'coming',
      label: 'Season 1 · Coming December 12',
    });
  });

  it('a playable show announcing its next season keeps Play and gets a header line', () => {
    const title = { playTarget: target, comingSoon: { availableFrom: DEC_12, seasonNumber: 2 } };
    expect(titlePlayState(title, NOW)).toEqual({ kind: 'play', target });
    expect(newSeasonLabel(title, NOW)).toBe('Season 2 · Coming December 12');
  });

  it('no header line for a scheduled title, nor once the date has passed', () => {
    expect(newSeasonLabel({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: null } }, NOW)).toBe('');
    const later = new Date(2026, 11, 13).getTime();
    expect(newSeasonLabel({ playTarget: target, comingSoon: { availableFrom: DEC_12, seasonNumber: 2 } }, later)).toBe('');
  });

  it('released titles play; titles without anything to play stay unavailable', () => {
    expect(titlePlayState({ playTarget: target, comingSoon: null }, NOW)).toEqual({ kind: 'play', target });
    expect(titlePlayState({ playTarget: target }, NOW)).toEqual({ kind: 'play', target });
    expect(titlePlayState({ playTarget: null, comingSoon: null }, NOW)).toEqual({ kind: 'unavailable' });
  });
});

describe('seasons and episodes', () => {
  it('a scheduled season tab says when it comes; a released one says nothing', () => {
    expect(seasonComingLabel({ availableFrom: DEC_12 }, NOW)).toBe('Coming December 12');
    expect(seasonComingLabel({ availableFrom: null }, NOW)).toBe('');
    expect(seasonComingLabel({}, NOW)).toBe('');
  });

  it('an unavailable coming-soon episode is announced with its date', () => {
    expect(episodeComingLabel({ available: false, availableFrom: DEC_12 }, NOW)).toBe('Coming December 12');
    expect(episodeComingLabel({ available: false, availableFrom: null }, NOW)).toBeNull();
    expect(episodeComingLabel({ available: true, availableFrom: null }, NOW)).toBeNull();
  });

  it('"Episodes" focuses a card even when no episode of the season is playable yet', () => {
    const scheduled = [
      { id: 'e1', available: false },
      { id: 'e2', available: false },
    ];
    expect(episodeFocusTargetId(scheduled, null)).toBe('e1');
    expect(episodeFocusTargetId([{ id: 'e1', available: false }, { id: 'e2', available: true }], null)).toBe('e2');
    expect(episodeFocusTargetId([{ id: 'e1', available: true }, { id: 'e2', available: true }], 'e2')).toBe('e2');
    expect(episodeFocusTargetId([], 'e2')).toBeNull();
  });
});

describe('player: coming soon refusal', () => {
  const refusal = {
    code: 'unknown' as const,
    retryable: true,
    cause: { name: 'ApiError', code: 'coming_soon', message: 'Coming soon: available on December 12, 2026.' },
  };

  it('shows the server message and offers no Try again', () => {
    expect(comingSoonMessage(refusal)).toBe('Coming soon: available on December 12, 2026.');
    expect(isRetryable(refusal)).toBe(false);
  });

  it('leaves other errors alone', () => {
    expect(comingSoonMessage({ cause: new TypeError('fetch failed') })).toBeNull();
    expect(isRetryable({ code: 'network', retryable: true, cause: new TypeError('fetch failed') })).toBe(true);
  });
});
