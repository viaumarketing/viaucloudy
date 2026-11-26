import { ClientCapabilities, Platform } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { buildCapabilities, PLATFORM_CAPABILITIES } from '../index';
import { detectWebCapabilities, type WebMediaEnvironment } from '../web';

describe('PLATFORM_CAPABILITIES', () => {
  it('has a valid StartPlayback capabilities profile for every platform', () => {
    for (const platform of Platform.options) {
      const caps = buildCapabilities(platform);
      expect(ClientCapabilities.safeParse(caps).success, platform).toBe(true);
      expect(caps.videoCodecs).toContain('h264');
      expect(caps.audioCodecs).toContain('aac');
      expect(caps.supportsHls).toBe(true);
    }
  });

  it('keeps platform-specific limits', () => {
    expect(PLATFORM_CAPABILITIES.ios.containers).not.toContain('mkv');
    expect(PLATFORM_CAPABILITIES.apple_tv.videoCodecs).not.toContain('vp9');
    expect(PLATFORM_CAPABILITIES.tizen.hdr).not.toContain('dolby_vision');
    expect(PLATFORM_CAPABILITIES.tizen.hdr).toContain('hdr10plus');
    expect(PLATFORM_CAPABILITIES.webos.hdr).toContain('dolby_vision');
    expect(PLATFORM_CAPABILITIES.android_tv.maxResolution).toEqual({ width: 3840, height: 2160 });
    expect(PLATFORM_CAPABILITIES.android.maxResolution).toEqual({ width: 1920, height: 1080 });
  });
});

describe('buildCapabilities', () => {
  it('caps the resolution to the physical screen, compared in landscape', () => {
    const caps = buildCapabilities('android', { screen: { width: 360, height: 800, scale: 2 } });
    expect(caps.maxResolution).toEqual({ width: 1600, height: 720 });
    // A big screen never raises the platform ceiling.
    expect(buildCapabilities('ios', { screen: { width: 430, height: 932, scale: 3 } }).maxResolution).toEqual(
      { width: 1920, height: 1080 },
    );
  });

  it('adds and replaces codec sets, normalising names', () => {
    const caps = buildCapabilities('android_tv', {
      add: { videoCodecs: ['AV1', 'hevc'], hdr: ['dolby_vision'] },
    });
    expect(caps.videoCodecs).toEqual(['h264', 'hevc', 'vp9', 'av1']);
    expect(caps.hdr).toEqual(['hdr10', 'hlg', 'dolby_vision']);
    expect(buildCapabilities('fire_tv', { videoCodecs: ['h264'], hdr: false })).toMatchObject({
      videoCodecs: ['h264'],
      hdr: [],
    });
  });

  it('clamps the bitrate ceiling to the contract range', () => {
    expect(buildCapabilities('web', { maxBitrateKbps: 50 }).maxBitrateKbps).toBe(200);
    expect(buildCapabilities('web', { maxBitrateKbps: 4500.4 }).maxBitrateKbps).toBe(4500);
    expect(buildCapabilities('web').maxBitrateKbps).toBeUndefined();
  });
});

/** A fake browser: `supported` lists the MIME strings canPlayType / isTypeSupported accept. */
function browser(
  supported: { element?: string[]; mse?: string[] },
  extra: Partial<WebMediaEnvironment> = {},
): WebMediaEnvironment {
  const element = new Set(supported.element ?? []);
  const mse = new Set(supported.mse ?? []);
  return {
    video: { canPlayType: (type) => (element.has(type) ? 'probably' : '') },
    mediaSource: { isTypeSupported: (type) => mse.has(type) },
    matchMedia: () => ({ matches: false }),
    screen: { width: 1440, height: 900 },
    devicePixelRatio: 2,
    ...extra,
  };
}

describe('detectWebCapabilities', () => {
  const chromeMse = [
    'video/mp4; codecs="avc1.640028"',
    'video/mp4; codecs="avc1.42E01E,mp4a.40.2"',
    'video/webm; codecs="vp9"',
    'video/mp4; codecs="av01.0.08M.08"',
    'audio/mp4; codecs="mp4a.40.2"',
    'audio/webm; codecs="opus"',
    'audio/mpeg',
    'audio/flac',
  ];

  it('detects a Chromium browser: MSE HLS, VP9/AV1, no HEVC, screen × DPR', () => {
    const caps = detectWebCapabilities(browser({ element: ['video/mp4', 'video/webm'], mse: chromeMse }));
    expect(caps).toMatchObject({
      platform: 'web',
      containers: ['mp4', 'webm'],
      videoCodecs: ['h264', 'vp9', 'av1'],
      audioCodecs: ['aac', 'opus', 'mp3', 'flac'],
      maxResolution: { width: 2880, height: 1800 },
      hdr: [],
      supportsHls: true,
      supportsDirectPlay: true,
    });
  });

  it('detects Safari: native HLS, HEVC, Dolby audio, HDR on an HDR display', () => {
    const element = [
      'application/vnd.apple.mpegurl',
      'video/mp4',
      'video/quicktime',
      'video/mp4; codecs="avc1.640028"',
      'video/mp4; codecs="hvc1.1.6.L120.90"',
      'video/mp4; codecs="hvc1.2.4.L153.B0"',
      'video/mp4; codecs="dvh1.05.06"',
      'audio/mp4; codecs="mp4a.40.2"',
      'audio/mp4; codecs="ac-3"',
      'audio/mp4; codecs="ec-3"',
    ];
    const caps = detectWebCapabilities(
      browser(
        { element },
        {
          mediaSource: null,
          matchMedia: (q) => ({ matches: q === '(dynamic-range: high)' }),
          screen: { width: 1512, height: 982 },
        },
      ),
    );
    expect(caps.supportsHls).toBe(true);
    expect(caps.containers).toEqual(['mp4', 'mov']);
    expect(caps.videoCodecs).toEqual(['h264', 'hevc']);
    expect(caps.audioCodecs).toEqual(['aac', 'ac3', 'eac3']);
    expect(caps.hdr).toEqual(['hdr10', 'hlg', 'dolby_vision']);
    expect(caps.maxResolution).toEqual({ width: 3024, height: 1964 });
  });

  it('reports no HLS without MSE or native support, and HDR only with a 10-bit decoder', () => {
    const caps = detectWebCapabilities(
      browser(
        { element: ['video/mp4', 'video/mp4; codecs="avc1.640028"'] },
        { mediaSource: null, matchMedia: () => ({ matches: true }) },
      ),
    );
    expect(caps.supportsHls).toBe(false);
    expect(caps.hdr).toEqual([]);
  });

  it('merges a TV runtime with its profile and keeps the 4K ceiling', () => {
    const caps = detectWebCapabilities({
      ...browser(
        { element: ['video/mp4', 'application/vnd.apple.mpegurl'], mse: [...chromeMse] },
        { screen: { width: 1920, height: 1080 }, devicePixelRatio: 1 },
      ),
      platform: 'tizen',
    });
    expect(caps.platform).toBe('tizen');
    expect(caps.maxResolution).toEqual({ width: 3840, height: 2160 });
    expect(caps.videoCodecs).toEqual(['h264', 'hevc', 'vp9', 'av1']);
    expect(caps.containers).toContain('mkv');
    expect(caps.hdr).toContain('hdr10plus');
  });

  it('honours an explicit ceiling and bitrate', () => {
    const caps = detectWebCapabilities({
      ...browser({ element: ['video/mp4'], mse: chromeMse }),
      maxResolution: { width: 1280, height: 720 },
      maxBitrateKbps: 3000,
    });
    expect(caps.maxResolution).toEqual({ width: 1280, height: 720 });
    expect(caps.maxBitrateKbps).toBe(3000);
  });

  it('falls back to the static web profile without any media API', () => {
    const caps = detectWebCapabilities({ video: null, mediaSource: null });
    expect(caps).toEqual(buildCapabilities('web'));
  });
});
