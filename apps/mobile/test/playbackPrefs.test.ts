import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  parseSettings,
  SAVER_MAX_BITRATE_KBPS,
  selectableQualities,
  streamLimits,
} from '../src/lib/playbackPrefs';

describe('parseSettings', () => {
  it('falls back to the defaults for missing or unknown values', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ cellularQuality: '8k' })).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ cellularQuality: 'saver' })).toEqual({ cellularQuality: 'saver' });
  });
});

describe('streamLimits', () => {
  const settings = { cellularQuality: '720p' as const };

  it('only applies the cellular setting on mobile data', () => {
    expect(streamLimits({ settings, onCellular: false, planMax: '2160p' })).toEqual({});
    expect(streamLimits({ settings, onCellular: true, planMax: '2160p' })).toEqual({ maxQuality: '720p' });
  });

  it('never asks for more than the plan allows', () => {
    expect(
      streamLimits({ settings: { cellularQuality: '1080p' }, onCellular: true, planMax: '720p' }),
    ).toEqual({
      maxQuality: '720p',
    });
  });

  it('caps the bitrate with "Save data"', () => {
    expect(
      streamLimits({ settings: { cellularQuality: 'saver' }, onCellular: true, planMax: '1080p' }),
    ).toEqual({
      maxQuality: '480p',
      maxBitrateKbps: SAVER_MAX_BITRATE_KBPS,
    });
  });

  it('lets "Best available" use the plan cap', () => {
    expect(
      streamLimits({ settings: { cellularQuality: 'max' }, onCellular: true, planMax: '1080p' }),
    ).toEqual({});
  });

  it('prefers a manual pick from the player, capped by the plan', () => {
    expect(streamLimits({ settings, onCellular: true, planMax: '1080p', manual: '2160p' })).toEqual({
      maxQuality: '1080p',
    });
    expect(streamLimits({ settings, onCellular: false, planMax: null, manual: '480p' })).toEqual({
      maxQuality: '480p',
    });
  });
});

describe('selectableQualities', () => {
  it('lists the title qualities best first, within the plan', () => {
    expect(selectableQualities(['720p', '2160p', '1080p', '480p', '720p'], '1080p')).toEqual([
      '1080p',
      '720p',
      '480p',
    ]);
    expect(selectableQualities(['720p', '2160p'], null)).toEqual(['2160p', '720p']);
    expect(selectableQualities([], '1080p')).toEqual([]);
  });
});
