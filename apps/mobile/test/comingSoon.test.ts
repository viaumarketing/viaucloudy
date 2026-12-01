import { describe, expect, it } from 'vitest';
import {
  episodeStatus,
  newSeasonLabel,
  scheduledCardLabel,
  seasonComingLabel,
  titlePlayState,
} from '../src/features/title/comingSoon';
import { canRetryPlayback, comingSoonMessage } from '../src/player/errors';

// Local times, so the expected day does not depend on the time zone the tests run in.
const NOW = new Date(2026, 11, 1, 10, 0).getTime();
const DEC_12 = new Date(2026, 11, 12, 18, 0).toISOString();
const target = { titleId: 't', episodeId: 'e', positionMs: 0, label: 'Play S1:E1' };

describe('title page: Play / coming soon', () => {
  it('a scheduled title shows its release date where Play would be', () => {
    expect(
      titlePlayState({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: null } }, NOW),
    ).toEqual({ kind: 'coming', label: 'Coming December 12' });
  });

  it('nothing playable yet with a scheduled season also shows the date instead of Play', () => {
    expect(
      titlePlayState({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: 1 } }, NOW),
    ).toEqual({ kind: 'coming', label: 'Season 1 · Coming December 12' });
  });

  it('a playable show announcing its next season keeps Play and gets a header line', () => {
    const detail = { playTarget: target, comingSoon: { availableFrom: DEC_12, seasonNumber: 2 } };
    expect(titlePlayState(detail, NOW)).toEqual({ kind: 'play', target });
    expect(newSeasonLabel(detail, NOW)).toBe('Season 2 · Coming December 12');
  });

  it('no header line for a scheduled title, nor once the date has passed', () => {
    expect(
      newSeasonLabel({ playTarget: null, comingSoon: { availableFrom: DEC_12, seasonNumber: null } }, NOW),
    ).toBe('');
    const later = new Date(2026, 11, 13).getTime();
    expect(
      newSeasonLabel({ playTarget: target, comingSoon: { availableFrom: DEC_12, seasonNumber: 2 } }, later),
    ).toBe('');
  });

  it('released titles play; titles without anything to play stay unavailable', () => {
    expect(titlePlayState({ playTarget: target, comingSoon: null }, NOW)).toEqual({ kind: 'play', target });
    expect(titlePlayState({ playTarget: target }, NOW)).toEqual({ kind: 'play', target });
    expect(titlePlayState({ playTarget: null, comingSoon: null }, NOW)).toEqual({ kind: 'unavailable' });
  });
});

describe('cards with a direct Play button (search)', () => {
  it('a scheduled title has no Play, only its date; an announced next season keeps Play', () => {
    expect(scheduledCardLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: null } }, NOW)).toBe(
      'Coming December 12',
    );
    expect(scheduledCardLabel({ comingSoon: { availableFrom: DEC_12, seasonNumber: 2 } }, NOW)).toBe('');
    expect(scheduledCardLabel({ comingSoon: null }, NOW)).toBe('');
    expect(scheduledCardLabel({}, NOW)).toBe('');
  });
});

describe('seasons and episodes', () => {
  it('a scheduled season says when it comes; a released one says nothing', () => {
    expect(seasonComingLabel({ availableFrom: DEC_12 }, NOW)).toBe('Coming December 12');
    expect(seasonComingLabel({ availableFrom: null }, NOW)).toBe('');
    expect(seasonComingLabel({}, NOW)).toBe('');
  });

  it('an unavailable coming-soon episode is announced and not playable', () => {
    expect(episodeStatus({ available: false, availableFrom: DEC_12, airDate: null }, '45m', NOW)).toEqual({
      playable: false,
      comingSoon: true,
      label: 'Coming December 12',
    });
  });

  it('other episodes keep their runtime or the unavailable wording', () => {
    expect(episodeStatus({ available: true, airDate: null }, '45m', NOW)).toEqual({
      playable: true,
      comingSoon: false,
      label: '45m',
    });
    expect(episodeStatus({ available: false, availableFrom: null, airDate: null }, '45m', NOW)).toMatchObject(
      {
        playable: false,
        comingSoon: false,
        label: 'Not available yet',
      },
    );
    expect(episodeStatus({ available: false, airDate: '2026-12-20' }, '', NOW).label).toMatch(
      /^Arrives Dec (19|20)$/,
    );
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
    expect(canRetryPlayback(refusal)).toBe(false);
  });

  it('leaves other errors alone', () => {
    expect(comingSoonMessage({ cause: new TypeError('fetch failed') })).toBeNull();
    expect(comingSoonMessage({ cause: undefined })).toBeNull();
    expect(canRetryPlayback({ retryable: true, cause: undefined })).toBe(true);
    expect(canRetryPlayback({ retryable: false, cause: undefined })).toBe(false);
  });
});
