import { describe, expect, it } from 'vitest';
import { ClientCapabilities, type ClientCapabilitiesInput } from '@viaucloudy/contracts';
import type { AudioStreamInfo, SubtitleStreamInfo } from '../../db/schema';
import {
  canEncodeHevc,
  containerSupported,
  decidePlayback,
  HEVC_BITRATE_FACTOR,
  hevcSegmentFormat,
  fitDimensions,
  ladderBitrateKbps,
  normalizeContainer,
  PlaybackNotSupportedError,
  qualityForDimensions,
  resolutionCap,
  type DecisionInput,
  type MediaFacts,
} from './decision';

const aac = (index: number, extra: Partial<AudioStreamInfo> = {}): AudioStreamInfo => ({
  index,
  codec: 'aac',
  language: 'en',
  title: null,
  channels: 2,
  channelLayout: 'stereo',
  bitrate: 128_000,
  isDefault: index === 1,
  ...extra,
});

const MP4: MediaFacts = {
  path: '/media/movies/a.mp4',
  container: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationMs: 7_200_000,
  bitrate: 5_000_000,
  videoCodec: 'h264',
  videoProfile: 'High',
  videoBitDepth: 8,
  width: 1920,
  height: 1080,
  frameRate: 23.976,
  hdr: 'sdr',
  audioStreams: [aac(1)],
  subtitleStreams: [],
};

const MKV: MediaFacts = { ...MP4, path: '/media/movies/a.mkv', container: 'matroska,webm' };

const caps = (c: Partial<ClientCapabilitiesInput> = {}) =>
  ClientCapabilities.parse({
    platform: 'web',
    containers: ['mp4'],
    videoCodecs: ['h264'],
    audioCodecs: ['aac', 'mp3', 'opus'],
    maxResolution: { width: 1920, height: 1080 },
    hdr: [],
    supportsHls: true,
    supportsDirectPlay: true,
    ...c,
  });

const decide = (media: MediaFacts, o: Partial<DecisionInput> & { c?: Partial<ClientCapabilitiesInput> } = {}) =>
  decidePlayback({
    media,
    caps: caps(o.c),
    planMaxQuality: o.planMaxQuality ?? '2160p',
    requestedMaxQuality: o.requestedMaxQuality ?? null,
    audioStreamIndex: o.audioStreamIndex === undefined ? (media.audioStreams[0]?.index ?? null) : o.audioStreamIndex,
    subtitle: o.subtitle ?? null,
    disableDirectStream: o.disableDirectStream,
    hevcOutput: o.hevcOutput,
    alwaysTranscode: o.alwaysTranscode,
  });

const pgs: SubtitleStreamInfo = {
  index: 3,
  codec: 'hdmv_pgs_subtitle',
  language: 'en',
  title: null,
  isDefault: false,
  isForced: false,
  isHearingImpaired: false,
  isText: false,
};

describe('decision engine', () => {
  it.each([
    // [label, media, overrides, expected method, expected reasons subset]
    ['browser + h264/aac mp4 → direct play', MP4, {}, 'direct_play', []],
    ['browser + mkv → direct stream (remux, audio copied)', MKV, {}, 'direct_stream', ['container_unsupported']],
    ['client listing mkv → direct play of mkv', MKV, { c: { containers: ['mp4', 'mkv'] } }, 'direct_play', []],
    ['hevc on h264-only browser → transcode', { ...MKV, videoCodec: 'hevc' }, {}, 'transcode', ['video_codec_unsupported']],
    ['hevc mkv on hevc-capable TV → direct stream', { ...MKV, videoCodec: 'hevc' }, { c: { videoCodecs: ['h264', 'hevc'], platform: 'tizen' } }, 'direct_stream', []],
    ['hevc mkv on iPhone → transcode (Apple refuses HEVC in MPEG-TS HLS)', { ...MKV, videoCodec: 'hevc' }, { c: { videoCodecs: ['h264', 'hevc'], platform: 'ios' } }, 'transcode', []],
    ['hevc mp4 on iPhone → direct play', { ...MP4, videoCodec: 'hevc' }, { c: { videoCodecs: ['h264', 'hevc'], platform: 'ios' } }, 'direct_play', []],
    ['hevc mkv on Android TV → direct stream', { ...MKV, videoCodec: 'hevc' }, { c: { videoCodecs: ['h264', 'hevc'], platform: 'android_tv' } }, 'direct_stream', []],
    ['av1 mkv on av1 client without mkv → transcode (av1 cannot go into TS)', { ...MKV, videoCodec: 'av1' }, { c: { videoCodecs: ['h264', 'av1'] } }, 'transcode', []],
    ['4k on a 1080p plan → transcode (downscale)', { ...MP4, width: 3840, height: 2160 }, { planMaxQuality: '1080p', c: { maxResolution: { width: 3840, height: 2160 } } }, 'transcode', ['resolution_above_cap']],
    ['4k on a 4k plan + 4k screen → direct play', { ...MP4, width: 3840, height: 2160 }, { c: { maxResolution: { width: 3840, height: 2160 } } }, 'direct_play', []],
    ['4k on a 1080p screen → transcode', { ...MP4, width: 3840, height: 2160 }, {}, 'transcode', ['resolution_above_cap']],
    ['viewer-requested 720p → transcode', MP4, { requestedMaxQuality: '720p' }, 'transcode', ['resolution_above_cap']],
    ['1080p on a phone reporting its portrait size (1080x2400) → direct play', MP4, { c: { platform: 'android', maxResolution: { width: 1080, height: 2400 } } }, 'direct_play', []],
    ['HDR10 on SDR client → transcode with tone mapping', { ...MKV, videoCodec: 'hevc', hdr: 'hdr10' as const }, { c: { videoCodecs: ['h264', 'hevc'] } }, 'transcode', ['hdr_unsupported']],
    ['HDR10 on HDR10 TV → direct stream', { ...MKV, videoCodec: 'hevc', hdr: 'hdr10' as const }, { c: { videoCodecs: ['hevc'], hdr: ['hdr10'], platform: 'webos' } }, 'direct_stream', []],
    ['HDR10+ plays where HDR10 does', { ...MP4, videoCodec: 'hevc', hdr: 'hdr10plus' as const }, { c: { videoCodecs: ['hevc'], hdr: ['hdr10'] } }, 'direct_play', []],
    ['Dolby Vision needs explicit support', { ...MP4, videoCodec: 'hevc', hdr: 'dolby_vision' as const }, { c: { videoCodecs: ['hevc'], hdr: ['hdr10'] } }, 'transcode', ['hdr_unsupported']],
    ['ac3 audio in mp4 on browser → direct stream with AAC audio', { ...MP4, audioStreams: [aac(1, { codec: 'ac3', channels: 6 })] }, {}, 'direct_stream', ['audio_codec_unsupported']],
    ['bitrate above client limit → transcode', MP4, { c: { maxBitrateKbps: 3000 } }, 'transcode', ['bitrate_above_limit']],
    ['10-bit h264 → transcode', { ...MP4, videoBitDepth: 10 }, {}, 'transcode', ['video_bit_depth_unsupported']],
    ['image subtitle selected → burn-in transcode', { ...MP4, subtitleStreams: [pgs] }, { subtitle: { kind: 'embedded' as const, stream: pgs } }, 'transcode', ['subtitle_burn_in']],
    ['text subtitle does not prevent direct play', MP4, { subtitle: { kind: 'external' as const, id: 'x' } }, 'direct_play', []],
    ['no direct play support → HLS', MP4, { c: { supportsDirectPlay: false } }, 'direct_stream', ['direct_play_unsupported']],
    ['keyframe index unusable → transcode', MKV, { disableDirectStream: true }, 'transcode', ['direct_stream_disabled']],
  ] as const)('%s', (_label, media, overrides, method, reasons) => {
    const d = decide(media as MediaFacts, overrides as Parameters<typeof decide>[1]);
    expect(d.method).toBe(method);
    for (const r of reasons) expect(d.reasons).toContain(r);
    if (method === 'direct_play') expect(d.reasons).toEqual([]);
  });

  describe('always transcode (transcoding.alwaysTranscode)', () => {
    const tv4k = { platform: 'android_tv' as const, containers: ['mp4', 'mkv'], videoCodecs: ['h264', 'hevc'], maxResolution: { width: 3840, height: 2160 }, hdr: ['hdr10' as const] };
    const uhdHevc: MediaFacts = { ...MKV, videoCodec: 'hevc', width: 3840, height: 2160, bitrate: 60_000_000, hdr: 'hdr10' };

    it('converts a file the TV could direct play, capped at the configured quality', () => {
      expect(decide(uhdHevc, { c: tv4k }).method).toBe('direct_play');
      const d = decide(uhdHevc, { c: tv4k, alwaysTranscode: { maxQuality: '1080p' } });
      expect(d.method).toBe('transcode');
      expect(d.quality).toBe('1080p');
      expect(d.video).toMatchObject({ action: 'transcode', codec: 'h264', width: 1920, height: 1080, bitrateKbps: 6_000, toneMap: true });
      expect(d.reasons).toContain('transcode_forced');
    });

    it('never remuxes either, and keeps a lower viewer or plan choice', () => {
      expect(decide(MKV, { alwaysTranscode: { maxQuality: '1080p' } }).method).toBe('transcode');
      expect(decide(MP4, { alwaysTranscode: { maxQuality: '1080p' }, requestedMaxQuality: '720p' }).quality).toBe('720p');
      expect(decide(MP4, { alwaysTranscode: { maxQuality: '720p' }, requestedMaxQuality: '1080p' }).quality).toBe('720p');
      expect(decide(uhdHevc, { c: tv4k, alwaysTranscode: { maxQuality: '2160p' }, planMaxQuality: '720p' }).quality).toBe('720p');
    });

    it('a device without HLS still gets the original file (the only thing it can play)', () => {
      const d = decide(MP4, { c: { supportsHls: false }, alwaysTranscode: { maxQuality: '1080p' } });
      expect(d.method).toBe('direct_play');
    });
  });

  it('non-default audio track: browsers cannot switch tracks natively → remux, native players direct play', () => {
    const media: MediaFacts = { ...MP4, audioStreams: [aac(1), aac(2, { language: 'es', isDefault: false })] };
    const web = decide(media, { audioStreamIndex: 2 });
    expect(web.method).toBe('direct_stream');
    expect(web.reasons).toContain('audio_track_not_default');
    expect(web.audio).toMatchObject({ streamIndex: 2, action: 'copy', codec: 'aac' });
    const ios = decide(media, { audioStreamIndex: 2, c: { platform: 'ios' } });
    expect(ios.method).toBe('direct_play');
    expect(decide(media, { audioStreamIndex: 1 }).method).toBe('direct_play');
  });

  it('transcode output: downscaled preserving aspect, even dimensions, ladder bitrate, tone mapping', () => {
    const d = decide({ ...MKV, videoCodec: 'hevc', width: 3840, height: 1606, hdr: 'hdr10', bitrate: 40_000_000 }, { planMaxQuality: '1080p' });
    expect(d.method).toBe('transcode');
    expect(d.video).toMatchObject({ action: 'transcode', codec: 'h264', width: 1920, height: 804, toneMap: true, bitrateKbps: 6000 });
    expect(d.quality).toBe('1080p');
    expect(d.audio).toMatchObject({ action: 'copy', codec: 'aac' });
    expect(d.bandwidthBps).toBeGreaterThan(6_000_000);

    const p720 = decide({ ...MKV, videoCodec: 'hevc' }, { planMaxQuality: '720p' });
    expect(p720.video).toMatchObject({ width: 1280, height: 720, bitrateKbps: 3000, toneMap: false });
    expect(p720.quality).toBe('720p');
    const p480 = decide({ ...MKV, videoCodec: 'hevc' }, { planMaxQuality: '480p' });
    expect(p480.video).toMatchObject({ width: 854, height: 480, bitrateKbps: 1500 });
    const uhd = decide({ ...MKV, videoCodec: 'vp9', width: 3840, height: 2160, bitrate: 30_000_000 }, { c: { maxResolution: { width: 3840, height: 2160 } } });
    expect(uhd.video).toMatchObject({ width: 3840, height: 2160, bitrateKbps: 16000 });
    expect(uhd.quality).toBe('2160p');
  });

  it('transcode never upscales and caps bits for low-bitrate sources and client limits', () => {
    const small = decide({ ...MKV, videoCodec: 'mpeg4', width: 640, height: 360, bitrate: 600_000, audioStreams: [aac(1, { bitrate: 96_000 })] });
    expect(small.video).toMatchObject({ width: 640, height: 360 });
    expect(small.video.bitrateKbps).toBe(800); // max(800, 504 * 1.5)
    expect(small.quality).toBe('480p');
    const limited = decide({ ...MP4, bitrate: 20_000_000 }, { c: { maxBitrateKbps: 2000 } });
    expect(limited.video.bitrateKbps).toBe(2000 - 128);
  });

  it('unsupported audio is transcoded to AAC stereo; TS-incompatible codecs are never copied', () => {
    const opus = decide({ ...MKV, audioStreams: [aac(1, { codec: 'opus', channels: 6 })] });
    expect(opus.method).toBe('direct_stream');
    expect(opus.audio).toMatchObject({ action: 'transcode', codec: 'aac', channels: 2, bitrateKbps: 192 });
    const truehd = decide({ ...MKV, audioStreams: [aac(1, { codec: 'truehd', channels: 8 })] }, { c: { audioCodecs: ['aac', 'truehd'] } });
    expect(truehd.audio).toMatchObject({ action: 'transcode', codec: 'aac' });
    const ac3Tv = decide({ ...MKV, audioStreams: [aac(1, { codec: 'ac3', channels: 6 })] }, { c: { audioCodecs: ['aac', 'ac3'], platform: 'webos' } });
    expect(ac3Tv.audio).toMatchObject({ action: 'copy', codec: 'ac3', channels: 6 });
  });

  it('typically interlaced sources (DVD MPEG-2, VC-1, broadcast TS) are deinterlaced when transcoded', () => {
    expect(decide({ ...MKV, videoCodec: 'mpeg2video', width: 720, height: 576 }).video.deinterlace).toBe(true);
    expect(decide({ ...MKV, videoCodec: 'vc1' }).video.deinterlace).toBe(true);
    const ts = decide({ ...MP4, path: '/rec/news.ts', container: 'mpegts' }, { c: { maxBitrateKbps: 1000 } });
    expect(ts.method).toBe('transcode');
    expect(ts.video.deinterlace).toBe(true);
    expect(decide({ ...MKV, videoCodec: 'hevc' }).video.deinterlace).toBe(false);
  });

  it('files without audio decide on video only', () => {
    const d = decide({ ...MP4, audioStreams: [] }, { audioStreamIndex: null });
    expect(d.method).toBe('direct_play');
    expect(d.audio).toBeNull();
  });

  it('throws PlaybackNotSupportedError when HLS is unavailable and direct play is impossible', () => {
    expect(() => decide(MKV, { c: { supportsHls: false } })).toThrow(PlaybackNotSupportedError);
    expect(decide(MP4, { c: { supportsHls: false } }).method).toBe('direct_play');
  });

  it('helpers: containers, quality buckets, caps, ladder', () => {
    expect(normalizeContainer('matroska,webm', '/a/b.mkv')).toBe('mkv');
    expect(normalizeContainer('matroska,webm', '/a/b.webm')).toBe('webm');
    expect(normalizeContainer('mov,mp4,m4a,3gp,3g2,mj2', '/a/b.MOV')).toBe('mov');
    expect(normalizeContainer('mov,mp4,m4a,3gp,3g2,mj2', '/a/b.m4v')).toBe('mp4');
    expect(normalizeContainer('mpegts', '/a/b.ts')).toBe('ts');
    expect(normalizeContainer('avi', '/a/b.avi')).toBe('avi');
    expect(containerSupported('mov', ['mp4'])).toBe(true);
    expect(containerSupported('mkv', ['mp4'])).toBe(false);
    expect(qualityForDimensions(1920, 1080)).toBe('1080p');
    expect(qualityForDimensions(1920, 800)).toBe('1080p');
    expect(qualityForDimensions(1440, 1080)).toBe('1080p');
    expect(qualityForDimensions(1280, 720)).toBe('720p');
    expect(qualityForDimensions(3840, 1600)).toBe('2160p');
    expect(qualityForDimensions(720, 576)).toBe('720p');
    expect(resolutionCap({ maxResolution: { width: 3840, height: 2160 } }, '1080p', '720p')).toEqual({ width: 1280, height: 720 });
    expect(resolutionCap({ maxResolution: { width: 1280, height: 720 } }, '2160p', null)).toEqual({ width: 1280, height: 720 });
    // Portrait-reported phone screens are compared in landscape.
    expect(resolutionCap({ maxResolution: { width: 1080, height: 2400 } }, '2160p', null)).toEqual({ width: 2400, height: 1080 });
    expect(resolutionCap({ maxResolution: { width: 1080, height: 2400 } }, '1080p', null)).toEqual({ width: 1920, height: 1080 });
    expect(fitDimensions(1920, 1080, { width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
    expect(fitDimensions(1918, 1078, { width: 3840, height: 2160 })).toEqual({ width: 1918, height: 1078 });
    expect(fitDimensions(1440, 1080, { width: 854, height: 480 })).toEqual({ width: 640, height: 480 });
    expect([480, 720, 1080, 1440, 2160].map(ladderBitrateKbps)).toEqual([1500, 3000, 6000, 10000, 16000]);
  });

  describe('HEVC output (transcoding.allowHevcOutput with a hardware encoder)', () => {
    const UHD_MKV: MediaFacts = { ...MKV, videoCodec: 'hevc', width: 3840, height: 2160, bitrate: 40_000_000 };
    const ANDROID_TV = { platform: 'android_tv' as const, containers: ['mp4', 'mkv', 'ts'], videoCodecs: ['h264', 'hevc'] };
    const HEVC_BROWSER = { platform: 'web' as const, containers: ['mp4', 'webm'], videoCodecs: ['h264', 'hevc', 'vp9'] };

    it('is only possible with the setting on and a hardware accelerator that has an HEVC encoder', () => {
      for (const hw of ['vaapi', 'qsv', 'nvenc', 'videotoolbox']) {
        expect(canEncodeHevc(true, hw), hw).toBe(true);
        expect(canEncodeHevc(false, hw), hw).toBe(false);
      }
      expect(canEncodeHevc(true, 'none')).toBe(false);
    });

    it('picks the segment container the client can decode HEVC in', () => {
      expect(hevcSegmentFormat({ platform: 'android_tv', containers: ['mp4', 'ts'], videoCodecs: ['hevc'] })).toBe('mpegts');
      expect(hevcSegmentFormat({ platform: 'tizen', containers: ['mp4', 'mkv', 'ts'], videoCodecs: ['h265'] })).toBe('mpegts');
      // Apple players and browsers refuse HEVC in MPEG-TS: fragmented MP4.
      expect(hevcSegmentFormat({ platform: 'ios', containers: ['mp4', 'mov', 'ts'], videoCodecs: ['h264', 'hevc'] })).toBe('fmp4');
      expect(hevcSegmentFormat({ platform: 'apple_tv', containers: ['mov'], videoCodecs: ['hevc'] })).toBe('fmp4');
      expect(hevcSegmentFormat({ platform: 'web', containers: ['mp4', 'ts'], videoCodecs: ['hevc'] })).toBe('fmp4');
      // An Android device that reports no TS falls back to fMP4.
      expect(hevcSegmentFormat({ platform: 'android', containers: ['mp4'], videoCodecs: ['hevc'] })).toBe('fmp4');
      // No HEVC decoder, or neither container → none.
      expect(hevcSegmentFormat({ platform: 'android_tv', containers: ['mp4', 'ts'], videoCodecs: ['h264'] })).toBeNull();
      expect(hevcSegmentFormat({ platform: 'web', containers: ['webm'], videoCodecs: ['hevc'] })).toBeNull();
      expect(hevcSegmentFormat({ platform: 'ios', containers: ['ts'], videoCodecs: ['hevc'] })).toBeNull();
    });

    it('transcodes to HEVC in MPEG-TS for a TV, with a smaller bitrate than H.264', () => {
      const h264 = decide(UHD_MKV, { planMaxQuality: '1080p', c: ANDROID_TV });
      const hevc = decide(UHD_MKV, { planMaxQuality: '1080p', c: ANDROID_TV, hevcOutput: true });
      expect(h264).toMatchObject({ method: 'transcode', hlsSegmentFormat: 'mpegts', video: { codec: 'h264', bitrateKbps: 6000 } });
      expect(hevc).toMatchObject({
        method: 'transcode',
        quality: '1080p',
        hlsSegmentFormat: 'mpegts',
        video: { action: 'transcode', codec: 'hevc', width: 1920, height: 1080, bitrateKbps: Math.round(6000 * HEVC_BITRATE_FACTOR) },
      });
      expect(hevc.bandwidthBps).toBeLessThan(h264.bandwidthBps);
    });

    it('uses fMP4 segments for browsers and Apple devices', () => {
      expect(decide(UHD_MKV, { planMaxQuality: '1080p', c: HEVC_BROWSER, hevcOutput: true })).toMatchObject({
        method: 'transcode',
        hlsSegmentFormat: 'fmp4',
        video: { codec: 'hevc' },
      });
      const iphone = { platform: 'ios' as const, containers: ['mp4', 'mov', 'ts'], videoCodecs: ['h264', 'hevc'] };
      // HEVC in mkv cannot be remuxed for the iPhone (no HEVC in TS): transcoded, to HEVC in fMP4.
      expect(decide({ ...MKV, videoCodec: 'hevc' }, { c: iphone, hevcOutput: true })).toMatchObject({
        method: 'transcode',
        hlsSegmentFormat: 'fmp4',
        video: { codec: 'hevc' },
      });
    });

    it('stays H.264 when the client cannot decode HEVC in a usable container, or the setting is off', () => {
      expect(decide(UHD_MKV, { planMaxQuality: '1080p', hevcOutput: true })).toMatchObject({ hlsSegmentFormat: 'mpegts', video: { codec: 'h264' } });
      expect(decide(UHD_MKV, { planMaxQuality: '1080p', c: { ...HEVC_BROWSER, containers: [] }, hevcOutput: true })).toMatchObject({
        hlsSegmentFormat: 'mpegts',
        video: { codec: 'h264' },
      });
      expect(decide(UHD_MKV, { planMaxQuality: '1080p', c: ANDROID_TV })).toMatchObject({ video: { codec: 'h264' } });
    });

    it('never changes direct play or direct stream (the video is not re-encoded)', () => {
      expect(decide({ ...MP4, videoCodec: 'hevc' }, { c: HEVC_BROWSER, hevcOutput: true })).toMatchObject({ method: 'direct_play', hlsSegmentFormat: 'mpegts' });
      expect(decide({ ...MKV, videoCodec: 'hevc' }, { c: ANDROID_TV, hevcOutput: true })).toMatchObject({ method: 'direct_play' });
      expect(decide({ ...MKV, videoCodec: 'hevc' }, { c: { ...ANDROID_TV, containers: ['mp4', 'ts'] }, hevcOutput: true })).toMatchObject({
        method: 'direct_stream',
        hlsSegmentFormat: 'mpegts',
        video: { action: 'copy', codec: 'hevc' },
      });
    });

    it('HDR sources are tone-mapped to 8-bit SDR HEVC like H.264', () => {
      const hdr = decide({ ...UHD_MKV, hdr: 'hdr10' }, { planMaxQuality: '1080p', c: ANDROID_TV, hevcOutput: true });
      expect(hdr.video).toMatchObject({ codec: 'hevc', toneMap: true });
    });
  });
});
