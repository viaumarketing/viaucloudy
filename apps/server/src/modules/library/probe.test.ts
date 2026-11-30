import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSampleVideo } from '../../../test/media';
import { FfprobeProber, mapProbeOutput, parseFrameRate, ProbeError, type FfprobeOutput } from './probe';

const fixture = (name: string): FfprobeOutput =>
  JSON.parse(readFileSync(path.join(__dirname, '../../../test/fixtures/library', name), 'utf8')) as FfprobeOutput;

describe('mapProbeOutput', () => {
  it('maps a 4K HDR10 remux with multiple audio/subtitle tracks and cover art', () => {
    const r = mapProbeOutput(fixture('ffprobe-hevc-hdr10.json'));
    expect(r).toMatchObject({
      container: 'matroska,webm',
      durationMs: 9_967_919,
      bitrate: 58_482_735,
      videoCodec: 'hevc', // not the mjpeg cover (attached_pic)
      videoProfile: 'Main 10',
      videoBitDepth: 10,
      width: 3840,
      height: 2160,
      frameRate: 23.976,
      hdr: 'hdr10',
    });
    expect(r.audioStreams).toEqual([
      { index: 1, codec: 'truehd', language: 'en', title: 'TrueHD Atmos 7.1', channels: 8, channelLayout: '7.1', bitrate: 4_573_227, isDefault: true },
      { index: 2, codec: 'ac3', language: 'en', title: 'AC3 5.1', channels: 6, channelLayout: '5.1(side)', bitrate: 640_000, isDefault: false },
      { index: 3, codec: 'eac3', language: 'es', title: 'Español', channels: 6, channelLayout: '5.1(side)', bitrate: 768_000, isDefault: false },
    ]);
    expect(r.subtitleStreams).toEqual([
      { index: 4, codec: 'hdmv_pgs_subtitle', language: 'en', title: 'English', isDefault: true, isForced: false, isHearingImpaired: false, isText: false },
      { index: 5, codec: 'subrip', language: 'en', title: 'English (Forced)', isDefault: false, isForced: true, isHearingImpaired: false, isText: true },
      { index: 6, codec: 'subrip', language: 'en', title: 'English SDH', isDefault: false, isForced: false, isHearingImpaired: true, isText: true },
      { index: 7, codec: 'ass', language: 'de', title: 'Deutsch', isDefault: false, isForced: false, isHearingImpaired: false, isText: true },
      { index: 8, codec: 'hdmv_pgs_subtitle', language: null, title: null, isDefault: false, isForced: false, isHearingImpaired: false, isText: false },
    ]);
  });

  it('detects Dolby Vision from the DOVI configuration record (mp4, mov_text subs)', () => {
    const r = mapProbeOutput(fixture('ffprobe-hevc-dolby-vision.json'));
    expect(r).toMatchObject({ hdr: 'dolby_vision', container: 'mov,mp4,m4a,3gp,3g2,mj2', durationMs: 7_353_088 });
    expect(r.subtitleStreams[0]).toMatchObject({ codec: 'mov_text', isText: true, language: 'en' });
  });

  it('detects HDR10+ from dynamic metadata side data', () => {
    expect(mapProbeOutput(fixture('ffprobe-hevc-hdr10plus.json')).hdr).toBe('hdr10plus');
  });

  it('detects HLG and tolerates N/A durations/bitrates (mpegts)', () => {
    const r = mapProbeOutput(fixture('ffprobe-hlg-mpegts.json'));
    expect(r).toMatchObject({ hdr: 'hlg', container: 'mpegts', bitrate: null, durationMs: 1_801_020, frameRate: 50 });
    expect(r.subtitleStreams[0]).toMatchObject({ codec: 'dvb_subtitle', isText: false, isHearingImpaired: true });
  });

  it('maps a real ffprobe output of an SDR h264 file', () => {
    const r = mapProbeOutput(fixture('ffprobe-h264-sdr.json'));
    expect(r).toMatchObject({ videoCodec: 'h264', videoBitDepth: 8, hdr: 'sdr', width: 320, height: 180, frameRate: 24, durationMs: 2023 });
    expect(r.audioStreams).toHaveLength(1);
  });

  it('detects Dolby Vision from the dvh1 codec tag alone', () => {
    const out = fixture('ffprobe-hevc-hdr10.json');
    out.streams![0] = { ...out.streams![0]!, codec_tag_string: 'dvh1', side_data_list: [] };
    expect(mapProbeOutput(out).hdr).toBe('dolby_vision');
  });

  it('rejects files without a video stream', () => {
    expect(() => mapProbeOutput({ streams: [{ index: 0, codec_type: 'audio', codec_name: 'flac' }], format: {} })).toThrow(ProbeError);
  });

  it('parses frame rates', () => {
    expect(parseFrameRate('24000/1001')).toBe(23.976);
    expect(parseFrameRate('30000/1001')).toBe(29.97);
    expect(parseFrameRate('25/1')).toBe(25);
    expect(parseFrameRate('0/0')).toBeNull();
    expect(parseFrameRate(undefined)).toBeNull();
  });
});

describe('FfprobeProber (real ffprobe)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vc-probe-'));

  it('probes a generated mkv with audio + embedded subtitles', async () => {
    const file = await createSampleVideo(path.join(dir, 'Sample (2020).mkv'), {
      durationSec: 2,
      width: 320,
      height: 180,
      audioLanguages: ['eng', 'fre'],
      subtitleLanguages: ['spa'],
    });
    const r = await new FfprobeProber('ffprobe').probe(file);
    expect(r).toMatchObject({ videoCodec: 'h264', width: 320, height: 180, hdr: 'sdr', frameRate: 24 });
    expect(r.durationMs).toBeGreaterThan(1500);
    expect(r.audioStreams.map((a) => a.language)).toEqual(['en', 'fr']);
    expect(r.subtitleStreams).toEqual([expect.objectContaining({ codec: 'subrip', language: 'es', isText: true })]);
  });

  it('reports a readable error for broken files', async () => {
    const file = path.join(dir, 'Broken (2020).mkv');
    writeFileSync(file, 'this is not a video');
    await expect(new FfprobeProber('ffprobe').probe(file)).rejects.toThrow(/Invalid data|EBML|moov|No video/i);
  });

  it('probes paths with spaces, colons and brackets (the protocol whitelist only allows local files)', async () => {
    const file = await createSampleVideo(path.join(dir, 'Mission: Impossible [4K] (1996).mkv'), { durationSec: 1, width: 160, height: 90 });
    expect((await new FfprobeProber('ffprobe').probe(file)).videoCodec).toBe('h264');
  });

  it('refuses playlists disguised as videos that point at network URLs', async () => {
    const file = path.join(dir, 'Disguised (2020).mkv');
    writeFileSync(file, '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nhttp://127.0.0.1:9/seg.ts\n#EXT-X-ENDLIST\n');
    await expect(new FfprobeProber('ffprobe').probe(file)).rejects.toBeInstanceOf(ProbeError);
  });

  it('never fetches the URLs of a DASH manifest disguised as a video (media-2)', async () => {
    // The dash demuxer opens its fragments outside -protocol_whitelist; only the demuxer whitelist stops it.
    const connections: string[] = [];
    const server = net.createServer((socket) => {
      connections.push(socket.remoteAddress ?? '?');
      socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      const file = path.join(dir, 'Beacon (2021).mkv');
      writeFileSync(
        file,
        `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">\n` +
          `<Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="100000" codecs="avc1.42c00d" width="320" height="180">` +
          `<BaseURL>http://127.0.0.1:${port}/beacon.mp4</BaseURL><SegmentBase indexRange="0-100"/></Representation></AdaptationSet></Period></MPD>\n`,
      );
      await expect(new FfprobeProber('ffprobe').probe(file)).rejects.toBeInstanceOf(ProbeError);
      await new Promise((r) => setTimeout(r, 200));
      expect(connections).toEqual([]);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it('still probes real mp4 and mpegts files with the demuxer whitelist', async () => {
    const mp4 = await createSampleVideo(path.join(dir, 'Plain (2020).mp4'), { durationSec: 1, width: 160, height: 90 });
    expect((await new FfprobeProber('ffprobe').probe(mp4)).container).toMatch(/mp4/);
    const ts = await createSampleVideo(path.join(dir, 'Broadcast (2020).ts'), { durationSec: 1, width: 160, height: 90 });
    expect((await new FfprobeProber('ffprobe').probe(ts)).container).toBe('mpegts');
  });

  it('kills ffprobe after the timeout', async () => {
    const slow = path.join(dir, 'slow-ffprobe.sh');
    writeFileSync(slow, '#!/bin/sh\nsleep 5\n');
    chmodSync(slow, 0o755);
    const started = Date.now();
    await expect(new FfprobeProber(slow, 200).probe('/tmp/x.mkv')).rejects.toThrow('ffprobe timed out');
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('reports a missing ffprobe binary', async () => {
    await expect(new FfprobeProber('/nonexistent/ffprobe').probe('/tmp/x.mkv')).rejects.toThrow(/ffprobe not found/);
  });
});
