import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDurationMs,
  formatEpisodeCode,
  formatEpisodeLabel,
  formatFileSize,
  formatMaturity,
  formatMaturityLevel,
  formatMoney,
  formatMonthlyEquivalent,
  formatPlatform,
  formatPlaybackTime,
  formatPrice,
  formatQuality,
  formatRelativeTime,
  formatRemainingTime,
  formatRuntime,
  formatSeasonName,
  formatSubscriptionStatus,
  formatTitleYears,
  formatYearRange,
  isEpisodeWatched,
} from '../index';

describe('runtime & durations', () => {
  it('formats runtimes in hours and minutes', () => {
    expect(formatRuntime(112)).toBe('1h 52m');
    expect(formatRuntime(45)).toBe('45m');
    expect(formatRuntime(120)).toBe('2h');
    expect(formatRuntime(0)).toBe('');
    expect(formatRuntime(null)).toBe('');
    expect(formatRuntime(-5)).toBe('');
    expect(formatRuntime(0.4)).toBe('1m');
    expect(formatRuntime(Number.NaN)).toBe('');
  });

  it('formats millisecond durations, never "0m" for something playable', () => {
    expect(formatDurationMs(6_720_000)).toBe('1h 52m');
    expect(formatDurationMs(20_000)).toBe('1m');
    expect(formatDurationMs(0)).toBe('');
  });

  it('formats the player clock as m:ss or h:mm:ss', () => {
    expect(formatPlaybackTime(0)).toBe('0:00');
    expect(formatPlaybackTime(65_400)).toBe('1:05');
    expect(formatPlaybackTime(754_000)).toBe('12:34');
    expect(formatPlaybackTime(3_729_999)).toBe('1:02:09');
    expect(formatPlaybackTime(65_000, { withHours: true })).toBe('0:01:05');
    expect(formatPlaybackTime(Number.NaN)).toBe('0:00');
    expect(formatPlaybackTime(-1000)).toBe('0:00');
  });

  it('formats the remaining time like the duration', () => {
    expect(formatRemainingTime(60_000, 600_000)).toBe('-9:00');
    expect(formatRemainingTime(60_000, 4_000_000)).toBe('-1:05:40');
    expect(formatRemainingTime(700_000, 600_000)).toBe('-0:00');
  });
});

describe('relative time & dates', () => {
  const now = new Date('2026-11-26T12:00:00Z');

  it('uses Intl.RelativeTimeFormat with numeric auto', () => {
    expect(formatRelativeTime('2026-11-26T11:59:30Z', { now })).toBe('just now');
    expect(formatRelativeTime('2026-11-26T11:59:30Z', { now: new Date('not a date') })).toBe('');
    expect(formatRelativeTime('garbage', { now })).toBe('');
    expect(formatRelativeTime('2026-11-26T11:57:00Z', { now })).toBe('3 minutes ago');
    expect(formatRelativeTime('2026-11-25T12:00:00Z', { now })).toBe('yesterday');
    expect(formatRelativeTime('2026-11-28T12:00:00Z', { now })).toBe('in 2 days');
    expect(formatRelativeTime('2026-08-26T12:00:00Z', { now })).toBe('3 months ago');
    expect(formatRelativeTime('2024-11-26T12:00:00Z', { now })).toBe('2 years ago');
    expect(formatRelativeTime('not a date', { now })).toBe('');
  });

  it('falls back to English when Intl.RelativeTimeFormat is missing (Hermes)', () => {
    const original = Intl.RelativeTimeFormat;
    Reflect.deleteProperty(Intl, 'RelativeTimeFormat');
    try {
      expect(formatRelativeTime('2026-11-26T09:00:00Z', { now })).toBe('3 hours ago');
      expect(formatRelativeTime('2026-11-27T12:00:00Z', { now })).toBe('in 1 day');
    } finally {
      Object.defineProperty(Intl, 'RelativeTimeFormat', {
        value: original,
        writable: true,
        configurable: true,
      });
    }
  });

  it('formats dates', () => {
    expect(formatDate('2026-03-04T10:00:00Z')).toBe('Mar 4, 2026');
    expect(formatDate('garbage')).toBe('');
  });
});

describe('titles & episodes', () => {
  it('formats years and ranges', () => {
    expect(formatYearRange(2019, 2023)).toBe('2019-2023');
    expect(formatYearRange('2019-05-01', '2023-01-10')).toBe('2019-2023');
    expect(formatYearRange(2019, 2019)).toBe('2019');
    expect(formatYearRange(2019)).toBe('2019');
    expect(formatYearRange(null, 2020)).toBe('2020');
    expect(formatYearRange(null)).toBe('');
    expect(formatYearRange(2019, 2023, { separator: '–' })).toBe('2019–2023');
  });

  it('shows a range only for ended shows', () => {
    expect(formatTitleYears({ type: 'movie', year: 2021, endDate: '2022-01-01' })).toBe('2021');
    expect(formatTitleYears({ type: 'show', year: 2019, endDate: '2023-06-01', status: 'Ended' })).toBe(
      '2019-2023',
    );
    expect(
      formatTitleYears({ type: 'show', year: 2019, endDate: '2023-06-01', status: 'Returning Series' }),
    ).toBe('2019');
    expect(
      formatTitleYears({
        type: 'show',
        releaseDate: '2020-02-02',
        endDate: '2021-01-01',
        status: 'Canceled',
      }),
    ).toBe('2020-2021');
  });

  it('formats episode codes like the server', () => {
    expect(formatEpisodeCode(1, 3)).toBe('S1:E3');
    expect(formatEpisodeLabel(2, 10, 'Glass Harbour')).toBe('S2:E10 · Glass Harbour');
    expect(formatEpisodeLabel(2, 10, null)).toBe('S2:E10');
    expect(formatSeasonName(0)).toBe('Specials');
    expect(formatSeasonName(3)).toBe('Season 3');
  });

  it('prefers the certification, else the maturity bucket', () => {
    expect(formatMaturity(13, 'PG-13')).toBe('PG-13');
    expect(formatMaturity(13, null)).toBe('13+');
    expect(formatMaturity(0)).toBe('All');
    expect(formatMaturity(12)).toBe('13+');
    expect(formatMaturity(99)).toBe('18+');
    expect(formatMaturityLevel(7)).toBe('Older kids (7+)');
    expect(formatMaturityLevel(18)).toBe('Adults (18+)');
  });

  it('labels qualities', () => {
    expect(formatQuality('2160p')).toBe('4K');
    expect(formatQuality('720p')).toBe('HD');
    expect(formatQuality('1080p', 'long')).toBe('Full HD (1080p)');
  });
});

describe('money', () => {
  it('formats minor units with the plan currency', () => {
    expect(formatMoney(999, 'usd')).toBe('$9.99');
    expect(formatMoney(1250, 'eur', { locale: 'de-DE' })).toBe('12,50 €');
    expect(formatMoney(1200, 'jpy')).toBe('¥1,200');
    expect(formatMoney(1000, 'usd', { trimZeros: true })).toBe('$10');
    expect(formatMoney(1050, 'usd', { trimZeros: true })).toBe('$10.50');
  });

  it('formats a price per interval', () => {
    expect(formatPrice({ priceCents: 999, currency: 'usd', interval: 'month' })).toBe('$9.99/mo');
    expect(
      formatPrice({ priceCents: 9999, currency: 'usd', interval: 'year' }, { intervalStyle: 'long' }),
    ).toBe('$99.99/year');
    expect(formatPrice({ priceCents: 0, currency: 'usd', interval: 'month' })).toBe('Free');
    expect(
      formatPrice({ priceCents: 0, currency: 'usd', interval: 'month' }, { freeLabel: 'Included' }),
    ).toBe('Included');
    expect(formatPrice({ priceCents: 1499, currency: 'gbp', interval: 'month' }, { locale: 'en-GB' })).toBe(
      '£14.99/mo',
    );
  });

  it('shows the monthly equivalent of yearly plans', () => {
    expect(formatMonthlyEquivalent({ priceCents: 9999, currency: 'usd', interval: 'year' })).toBe('$8.33/mo');
    expect(formatMonthlyEquivalent({ priceCents: 999, currency: 'usd', interval: 'month' })).toBeNull();
  });
});

describe('misc', () => {
  it('formats file sizes in binary units', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(1_503_238_554)).toBe('1.4 GB');
    expect(formatFileSize(820 * 1024 * 1024)).toBe('820 MB');
    expect(formatFileSize(5 * 1024 ** 4)).toBe('5 TB');
    expect(formatFileSize(null)).toBe('');
  });

  it('labels subscription statuses and platforms', () => {
    expect(formatSubscriptionStatus('trialing')).toBe('Free trial');
    expect(formatSubscriptionStatus('past_due')).toBe('Payment overdue');
    expect(formatPlatform('tizen')).toBe('Samsung TV');
    expect(formatPlatform('apple_tv')).toBe('Apple TV');
    expect(formatPlatform('something-new')).toBe('something-new');
  });
});

describe('formatComingSoon', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  it('words title and season releases, with the year only when it differs', async () => {
    const { formatComingSoon, isComingSoon } = await import('./time');
    expect(formatComingSoon({ availableFrom: '2026-12-12T15:00:00Z', seasonNumber: null }, { now })).toBe('Coming December 12');
    expect(formatComingSoon({ availableFrom: '2026-12-12T15:00:00Z', seasonNumber: 2 }, { now })).toBe('Season 2 · Coming December 12');
    expect(formatComingSoon('2027-01-05T15:00:00Z', { now })).toBe('Coming January 5, 2027');
    expect(formatComingSoon('2026-11-01T00:00:00Z', { now })).toBe('');
    expect(formatComingSoon(null, { now })).toBe('');
    expect(isComingSoon('2026-12-12T15:00:00Z', now)).toBe(true);
    expect(isComingSoon('2026-11-01T00:00:00Z', now)).toBe(false);
  });
});

describe('isEpisodeWatched', () => {
  it('uses `watched` (kept while rewatching), else `completed` from older servers', () => {
    expect(isEpisodeWatched({ completed: false, watched: true })).toBe(true);
    expect(isEpisodeWatched({ completed: false, watched: false })).toBe(false);
    expect(isEpisodeWatched({ completed: true })).toBe(true);
    expect(isEpisodeWatched({ completed: false })).toBe(false);
  });
});
