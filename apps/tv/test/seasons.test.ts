import { describe, expect, it } from 'vitest';
import { initialSeasonNumber, seasonFromLabel } from '../src/features/title/seasons';

const season = (seasonNumber: number) => ({
  id: `00000000-0000-4000-8000-00000000000${seasonNumber}`,
  seasonNumber,
  name: seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`,
  episodeCount: 3,
  airDate: null,
  poster: null,
});
const target = (label: string) => ({ titleId: 't', episodeId: 'e', positionMs: 0, label });

describe('title page seasons', () => {
  it('reads the season from the play target label', () => {
    expect(seasonFromLabel('Resume S2:E1')).toBe(2);
    expect(seasonFromLabel('Play S10:E3')).toBe(10);
    expect(seasonFromLabel('Resume')).toBeNull();
    expect(seasonFromLabel(undefined)).toBeNull();
  });

  it('opens on the season Play continues (not always the first)', () => {
    const seasons = [season(1), season(2), season(0)];
    expect(initialSeasonNumber({ seasons, playTarget: target('Resume S2:E1') })).toBe(2);
    expect(initialSeasonNumber({ seasons, playTarget: target('Play S1:E1') })).toBe(1);
  });

  it('falls back to the first regular season (specials last), whatever the label says', () => {
    expect(initialSeasonNumber({ seasons: [season(0), season(1)], playTarget: null })).toBe(1);
    expect(initialSeasonNumber({ seasons: [season(1), season(2)], playTarget: target('Play S7:E1') })).toBe(1);
    expect(initialSeasonNumber({ seasons: [season(0)], playTarget: null })).toBe(0);
    expect(initialSeasonNumber({ seasons: [], playTarget: null })).toBe(1);
  });
});
