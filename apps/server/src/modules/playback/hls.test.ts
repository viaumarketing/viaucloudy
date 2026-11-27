import { describe, expect, it } from 'vitest';
import type { VideoPlan } from './decision';
import {
  audioCodecString,
  codecsAttribute,
  h264Level,
  keyframeSegments,
  masterPlaylist,
  mediaPlaylist,
  parseProgressSpeed,
  parseSegmentList,
  uniformSegments,
  videoCodecString,
} from './hls';

const video = (o: Partial<VideoPlan> = {}): VideoPlan => ({
  action: 'transcode',
  codec: 'h264',
  width: 1920,
  height: 1080,
  frameRate: 23.976,
  bitrateKbps: 6000,
  toneMap: false,
  burnInSubtitleIndex: null,
  deinterlace: false,
  sourceCodec: 'h264',
  sourceProfile: 'High',
  sourceBitDepth: 8,
  sourceHdr: 'sdr',
  ...o,
});

describe('HLS helpers', () => {
  it('uniform segments: exact durations, remainder last, tiny tail folded in', () => {
    expect(uniformSegments(12.023, 4)).toEqual([
      { index: 0, start: 0, duration: 4 },
      { index: 1, start: 4, duration: 4 },
      { index: 2, start: 8, duration: expect.closeTo(4.023, 6) },
    ]);
    const s = uniformSegments(13, 6);
    expect(s.map((x) => x.duration)).toEqual([6, 6, 1]);
    expect(uniformSegments(3, 6)).toEqual([{ index: 0, start: 0, duration: 3 }]);
    expect(uniformSegments(0, 6)).toEqual([]);
    const long = uniformSegments(7_200, 6);
    expect(long).toHaveLength(1200);
    expect(long.reduce((a, b) => a + b.duration, 0)).toBeCloseTo(7_200, 6);
  });

  it('keyframe segments: greedy ≥ target, isolated keyframes only, start at 0', () => {
    const kf = [0.006, 1.506, 3.714, 4.631, 4.714, 6.214, 8.923, 10.131, 11.006, 13.339, 16.006, 16.131, 18.214];
    const s = keyframeSegments(kf, 20, 4);
    expect(s.map((x) => x.start)).toEqual([0, 6.214, 11.006, 18.214]);
    expect(s.at(-1)!.duration).toBeCloseTo(1.786, 6);
    expect(s.reduce((a, b) => a + b.duration, 0)).toBeCloseTo(20, 6);
    // No keyframe late enough → one segment; keyframe within 0.5s of the end is not a boundary.
    expect(keyframeSegments([0, 1, 2], 10, 6)).toHaveLength(1);
    expect(keyframeSegments([0, 6, 9.8], 10, 3).map((x) => x.start)).toEqual([0, 6]);
  });

  it('media playlist lists every segment (VOD, seekable) with the token', () => {
    const text = mediaPlaylist({ segments: uniformSegments(13, 6), query: '?token=abc' });
    expect(text).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXTINF:6.000000,',
        '0.ts?token=abc',
        '#EXTINF:6.000000,',
        '1.ts?token=abc',
        '#EXTINF:1.000000,',
        '2.ts?token=abc',
        '#EXT-X-ENDLIST',
        '',
      ].join('\n'),
    );
    // TARGETDURATION is the longest segment rounded to the nearest integer (RFC 8216)
    expect(mediaPlaylist({ segments: [{ index: 0, start: 0, duration: 6.6 }], query: '' })).toContain('#EXT-X-TARGETDURATION:7');
    expect(mediaPlaylist({ segments: [{ index: 0, start: 0, duration: 6.02 }], query: '' })).toContain('#EXT-X-TARGETDURATION:6');
  });

  it('fMP4 media playlist: version 7, the init segment map and .m4s segments, all with the token', () => {
    const text = mediaPlaylist({ segments: uniformSegments(13, 6), query: '?token=abc', segmentFormat: 'fmp4' });
    expect(text).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXT-X-MAP:URI="init.mp4?token=abc"',
        '#EXTINF:6.000000,',
        '0.m4s?token=abc',
        '#EXTINF:6.000000,',
        '1.m4s?token=abc',
        '#EXTINF:1.000000,',
        '2.m4s?token=abc',
        '#EXT-X-ENDLIST',
        '',
      ].join('\n'),
    );
    expect(mediaPlaylist({ segments: uniformSegments(6, 6), query: '', segmentFormat: 'mpegts' })).toContain('#EXT-X-VERSION:3');
  });

  it('master playlist with BANDWIDTH, RESOLUTION, FRAME-RATE and CODECS', () => {
    const text = masterPlaylist({ variantUri: 'v0/index.m3u8?token=t', bandwidthBps: 6_792_000, width: 1920, height: 1080, frameRate: 23.976, codecs: 'avc1.640028,mp4a.40.2' });
    expect(text).toBe(
      '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=6792000,RESOLUTION=1920x1080,FRAME-RATE=23.976,CODECS="avc1.640028,mp4a.40.2"\nv0/index.m3u8?token=t\n',
    );
  });

  it('CODECS strings', () => {
    expect(videoCodecString(video())).toBe('avc1.640028'); // High@4.0 for 1080p24
    expect(videoCodecString(video({ frameRate: 60 }))).toBe('avc1.64002a'); // 4.2
    expect(videoCodecString(video({ width: 3840, height: 2160, frameRate: 24 }))).toBe('avc1.640033'); // 5.1
    expect(videoCodecString(video({ width: 640, height: 360 }))).toBe('avc1.64001e'); // 3.0
    expect(videoCodecString(video({ action: 'copy', sourceProfile: 'Main', width: 1280, height: 720 }))).toBe('avc1.4d0028');
    expect(videoCodecString(video({ action: 'copy', codec: 'hevc', sourceProfile: 'Main 10', sourceBitDepth: 10, width: 3840, height: 2160 }))).toBe('hvc1.2.4.L150.B0');
    expect(videoCodecString(video({ action: 'copy', codec: 'hevc', sourceProfile: 'Main', sourceBitDepth: 8 }))).toBe('hvc1.1.6.L120.B0');
    // HEVC transcodes are 8-bit Main whatever the source was.
    expect(videoCodecString(video({ action: 'transcode', codec: 'hevc', sourceProfile: 'Main 10', sourceBitDepth: 10 }))).toBe('hvc1.1.6.L120.B0');
    expect(videoCodecString(video({ action: 'transcode', codec: 'hevc', width: 3840, height: 2160, frameRate: 24 }))).toBe('hvc1.1.6.L150.B0');
    expect(audioCodecString({ streamIndex: 1, action: 'copy', codec: 'ac3', channels: 6, bitrateKbps: 640 })).toBe('ac-3');
    expect(audioCodecString({ streamIndex: 1, action: 'copy', codec: 'eac3', channels: 6, bitrateKbps: 640 })).toBe('ec-3');
    expect(audioCodecString(null)).toBeNull();
    expect(codecsAttribute(video(), { streamIndex: 1, action: 'transcode', codec: 'aac', channels: 2, bitrateKbps: 192 })).toBe('avc1.640028,mp4a.40.2');
    expect(codecsAttribute(video(), null)).toBe('avc1.640028');
    expect(h264Level(1280, 720, 30)).toBe(40);
  });

  it('parses the segment muxer list and ffmpeg progress', () => {
    expect(parseSegmentList('00003.ts,14.630000,18.922000\n00004.ts,18.923000,22.005000\n')).toEqual([3, 4]);
    expect(parseSegmentList('')).toEqual([]);
    expect(parseProgressSpeed('frame=10\nspeed=2.5x\nprogress=continue\nspeed= 3.25x\n')).toBe(3.25);
    expect(parseProgressSpeed('speed=N/A\n')).toBeNull();
  });
});
