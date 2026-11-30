import { describe, expect, it } from 'vitest';
import type { AudioPlan, VideoPlan } from './decision';
import {
  buildKeyframeProbeArgs,
  buildRemuxArgs,
  buildStartTimeProbeArgs,
  buildSubtitleExtractArgs,
  buildTranscodeArgs,
  buildVideoPipeline,
  INIT_SEGMENT_FILE,
  isSafeContainer,
  outputCodec,
  SAFE_INPUT_ARGS,
  segmentFileName,
  toneMapChain,
  TS_BASE_OFFSET_SEC,
  type TranscodeJobSpec,
} from './ffmpeg-args';

const video: VideoPlan = {
  action: 'transcode',
  codec: 'h264',
  width: 1280,
  height: 720,
  frameRate: 23.976,
  bitrateKbps: 3000,
  toneMap: false,
  burnInSubtitleIndex: null,
  deinterlace: false,
  sourceCodec: 'hevc',
  sourceProfile: 'Main 10',
  sourceBitDepth: 10,
  sourceHdr: 'sdr',
};
const audio: AudioPlan = { streamIndex: 2, action: 'transcode', codec: 'aac', channels: 2, bitrateKbps: 192 };

const spec = (o: Partial<TranscodeJobSpec> = {}): TranscodeJobSpec => ({
  input: '/media/movies/A: B.mkv',
  sourceContainer: 'mkv',
  outputDir: '/transcode/sid/v0/j1',
  startSegment: 0,
  segmentSeconds: 6,
  video,
  audio,
  hwAccel: 'none',
  vaapiDevice: '/dev/dri/renderD128',
  preset: 'veryfast',
  features: { zscale: true },
  ...o,
});

/** Value following a flag (first occurrence). */
const arg = (args: string[], flag: string): string | undefined => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

describe('ffmpeg argument builders', () => {
  it('software transcode: hls muxer, forced keyframes, x264 capped CRF, AAC stereo, safe input path', () => {
    const { args, hwAccel } = buildTranscodeArgs(spec());
    expect(hwAccel).toBe('none');
    expect(arg(args, '-i')).toBe('file:/media/movies/A: B.mkv');
    expect(args).not.toContain('-ss'); // segment 0: no seek
    expect(arg(args, '-map')).toBe('0:V:0');
    expect(args.join(' ')).toContain('-map 0:2');
    expect(arg(args, '-vf')).toBe('scale=1280:720:flags=bicubic,format=yuv420p');
    expect(arg(args, '-c:v')).toBe('libx264');
    expect(arg(args, '-preset')).toBe('veryfast');
    expect(arg(args, '-profile:v')).toBe('high');
    expect(arg(args, '-maxrate')).toBe('3000k');
    expect(arg(args, '-bufsize')).toBe('6000k');
    expect(arg(args, '-sc_threshold')).toBe('0');
    expect(arg(args, '-force_key_frames')).toBe('expr:gte(t,n_forced*6)');
    expect(arg(args, '-c:a')).toBe('aac');
    expect(arg(args, '-ac')).toBe('2');
    expect(arg(args, '-b:a')).toBe('192k');
    expect(arg(args, '-output_ts_offset')).toBe(String(TS_BASE_OFFSET_SEC));
    expect(arg(args, '-f')).toBe('hls');
    expect(arg(args, '-hls_time')).toBe('6');
    expect(arg(args, '-hls_segment_type')).toBe('mpegts');
    expect(arg(args, '-hls_list_size')).toBe('0');
    expect(arg(args, '-hls_flags')).toBe('temp_file');
    expect(arg(args, '-start_number')).toBe('0');
    expect(arg(args, '-hls_segment_filename')).toBe('/transcode/sid/v0/j1/%05d.ts');
    expect(args.at(-1)).toBe('/transcode/sid/v0/j1/ffmpeg.m3u8');
    expect(args).toContain('-sn');
    expect(args.slice(0, 8)).toEqual(['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y']);
  });

  it('restart at segment k: accurate input seek, aligned start_number and ts offset', () => {
    const { args } = buildTranscodeArgs(spec({ startSegment: 7 }));
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(arg(args, '-ss')).toBe('42');
    expect(arg(args, '-start_number')).toBe('7');
    expect(arg(args, '-output_ts_offset')).toBe(String(42 + TS_BASE_OFFSET_SEC));
  });

  it('unindexed containers (MPEG-TS) pre-roll: earlier input seek + output seek', () => {
    const { args } = buildTranscodeArgs(spec({ startSegment: 7, sourceContainer: 'ts' }));
    const i = args.indexOf('-i');
    expect(args.slice(i - 2, i)).toEqual(['-ss', '32']);
    expect(args.slice(i + 2, i + 4)).toEqual(['-ss', '10']);
    expect(arg(args, '-output_ts_offset')).toBe('52');
    const early = buildTranscodeArgs(spec({ startSegment: 1, sourceContainer: 'ts' })).args;
    const j = early.indexOf('-i');
    expect(early[j - 2]).not.toBe('-ss'); // 6s < pre-roll: decode from the start
    expect(early.slice(j + 2, j + 4)).toEqual(['-ss', '6']);
  });

  it('audio copy / no audio', () => {
    const copy = buildTranscodeArgs(spec({ audio: { ...audio, action: 'copy', codec: 'ac3', channels: 6 } })).args;
    expect(arg(copy, '-c:a')).toBe('copy');
    expect(copy).not.toContain('-ac');
    const none = buildTranscodeArgs(spec({ audio: null })).args;
    expect(none).toContain('-an');
    expect(none.filter((a) => a === '-map')).toHaveLength(1);
  });

  it('HDR → SDR tone mapping (zscale + tonemap, software fallback without libzimg)', () => {
    const hdr = { ...video, toneMap: true };
    expect(arg(buildTranscodeArgs(spec({ video: hdr })).args, '-vf')).toBe(
      'zscale=w=1280:h=720:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p',
    );
    expect(toneMapChain(1920, 1080, { zscale: false })).toEqual(['scale=1920:1080:flags=bicubic:out_color_matrix=bt709', 'format=yuv420p']);
  });

  it('interlaced sources are deinterlaced first (and force the software filter path on GPUs)', () => {
    const di = { ...video, deinterlace: true };
    expect(arg(buildTranscodeArgs(spec({ video: di })).args, '-vf')).toBe(
      'yadif=mode=send_frame:parity=auto:deint=interlaced,scale=1280:720:flags=bicubic,format=yuv420p',
    );
    const vaapi = buildVideoPipeline(spec({ hwAccel: 'vaapi', video: di }));
    expect(vaapi.vf).toBe('yadif=mode=send_frame:parity=auto:deint=interlaced,scale=1280:720:flags=bicubic,format=nv12,hwupload');
  });

  it('image subtitle burn-in uses a filter graph mapped as [vout]', () => {
    const { args } = buildTranscodeArgs(spec({ video: { ...video, burnInSubtitleIndex: 4 } }));
    expect(args).not.toContain('-vf');
    expect(arg(args, '-filter_complex')).toBe(
      '[0:V:0]scale=1280:720:flags=bicubic,format=yuv420p[base];[0:4]scale=1280:720,format=yuva420p[sub];[base][sub]overlay=eof_action=pass:repeatlast=0,format=yuv420p[vout]',
    );
    expect(arg(args, '-map')).toBe('[vout]');
  });

  describe('hardware acceleration', () => {
    it('VAAPI: full GPU pipeline (hw decode, scale_vaapi, h264_vaapi)', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'vaapi' }));
      expect(p.hwAccel).toBe('vaapi');
      expect(p.inputArgs).toEqual(['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi']);
      expect(p.vf).toBe('scale_vaapi=w=1280:h=720:format=nv12');
      expect(p.encoderArgs.slice(0, 2)).toEqual(['-c:v', 'h264_vaapi']);
      expect(p.encoderArgs).toEqual(expect.arrayContaining(['-b:v', '3000k', '-maxrate', '3000k', '-bufsize', '6000k']));
      const { args } = buildTranscodeArgs(spec({ hwAccel: 'vaapi', startSegment: 2 }));
      // hw options precede the seek + input
      expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-ss'));
      expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    });

    it('VAAPI with tone mapping: software filters then hwupload', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'vaapi', video: { ...video, toneMap: true } }));
      expect(p.inputArgs).toEqual(['-init_hw_device', 'vaapi=va:/dev/dri/renderD128', '-filter_hw_device', 'va', '-hwaccel', 'vaapi', '-hwaccel_device', 'va']);
      expect(p.vf).toMatch(/^zscale=w=1280:h=720:t=linear.*tonemap=tonemap=hable.*,format=nv12,hwupload$/);
      expect(p.vf).not.toContain('format=yuv420p');
    });

    it('QSV: qsv decoder for known codecs, scale_qsv, h264_qsv with forced IDR', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'qsv' }));
      expect(p.hwAccel).toBe('qsv');
      expect(p.inputArgs).toEqual([
        '-init_hw_device', 'vaapi=va:/dev/dri/renderD128', '-init_hw_device', 'qsv=qs@va', '-filter_hw_device', 'qs',
        '-hwaccel', 'qsv', '-hwaccel_device', 'qs', '-hwaccel_output_format', 'qsv', '-c:v', 'hevc_qsv',
      ]);
      expect(p.vf).toBe('scale_qsv=w=1280:h=720:format=nv12');
      expect(p.encoderArgs).toEqual(expect.arrayContaining(['-c:v', 'h264_qsv', '-forced_idr', '1', '-preset', 'veryfast']));
      // A codec QSV cannot decode: software decode + upload
      const sw = buildVideoPipeline(spec({ hwAccel: 'qsv', video: { ...video, sourceCodec: 'mpeg4' } }));
      expect(sw.inputArgs).not.toContain('-hwaccel');
      expect(sw.vf).toBe('scale=1280:720:flags=bicubic,format=nv12,hwupload=extra_hw_frames=64,format=qsv');
    });

    it('NVENC: cuda decode + scale_cuda + h264_nvenc; software filters when tone mapping', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'nvenc', preset: 'fast' }));
      expect(p.inputArgs).toEqual(['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda']);
      expect(p.vf).toBe('scale_cuda=1280:720:format=yuv420p');
      expect(p.encoderArgs).toEqual(expect.arrayContaining(['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-forced-idr', '1']));
      const tm = buildVideoPipeline(spec({ hwAccel: 'nvenc', video: { ...video, toneMap: true } }));
      expect(tm.inputArgs).toEqual(['-hwaccel', 'cuda']);
      expect(tm.vf).toMatch(/tonemap=tonemap=hable.*format=yuv420p$/);
    });

    it('VideoToolbox: hw decode, software scaling, h264_videotoolbox', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'videotoolbox' }));
      expect(p.inputArgs).toEqual(['-hwaccel', 'videotoolbox']);
      expect(p.vf).toBe('scale=1280:720:flags=bicubic,format=yuv420p');
      expect(p.encoderArgs).toEqual(['-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-allow_sw', '1', '-b:v', '3000k']);
    });

    it('burn-in with VAAPI overlays in software before uploading', () => {
      const p = buildVideoPipeline(spec({ hwAccel: 'vaapi', video: { ...video, burnInSubtitleIndex: 3 } }));
      expect(p.vf).toBeNull();
      expect(p.filterComplex).toBe(
        '[0:V:0]scale=1280:720:flags=bicubic[base];[0:3]scale=1280:720,format=yuva420p[sub];[base][sub]overlay=eof_action=pass:repeatlast=0,format=yuv420p,format=nv12,hwupload[vout]',
      );
    });
  });

  describe('HEVC output (hardware encoders only)', () => {
    const hevc: VideoPlan = { ...video, codec: 'hevc', bitrateKbps: 2000 };

    it('picks the HEVC encoder of each accelerator with the 8-bit Main profile', () => {
      const cases = [
        ['vaapi', ['-c:v', 'hevc_vaapi', '-profile:v', 'main', '-b:v', '2000k', '-maxrate', '2000k', '-bufsize', '4000k']],
        ['qsv', ['-c:v', 'hevc_qsv', '-preset', 'veryfast', '-profile:v', 'main', '-forced_idr', '1', '-b:v', '2000k', '-maxrate', '2000k', '-bufsize', '4000k']],
        ['nvenc', ['-c:v', 'hevc_nvenc', '-preset', 'p3', '-profile:v', 'main', '-rc', 'vbr', '-forced-idr', '1', '-b:v', '2000k', '-maxrate', '2000k', '-bufsize', '4000k']],
        // VideoToolbox must not fall back to Apple's software HEVC encoder.
        ['videotoolbox', ['-c:v', 'hevc_videotoolbox', '-profile:v', 'main', '-allow_sw', '0', '-b:v', '2000k']],
      ] as const;
      for (const [hwAccel, encoderArgs] of cases) {
        const p = buildVideoPipeline(spec({ hwAccel, video: hevc }));
        expect(p.codec, hwAccel).toBe('hevc');
        expect(p.hwAccel, hwAccel).toBe(hwAccel);
        expect(p.encoderArgs, hwAccel).toEqual(encoderArgs);
      }
    });

    it('keeps the GPU pipelines (8-bit nv12 frames) and the software-filter upload path', () => {
      const gpu = buildVideoPipeline(spec({ hwAccel: 'vaapi', video: hevc }));
      expect(gpu.inputArgs).toEqual(['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi']);
      expect(gpu.vf).toBe('scale_vaapi=w=1280:h=720:format=nv12');
      const toneMapped = buildVideoPipeline(spec({ hwAccel: 'vaapi', video: { ...hevc, toneMap: true } }));
      expect(toneMapped.vf).toMatch(/tonemap=tonemap=hable.*,format=nv12,hwupload$/);
      expect(toneMapped.encoderArgs.slice(0, 2)).toEqual(['-c:v', 'hevc_vaapi']);
      expect(buildVideoPipeline(spec({ hwAccel: 'nvenc', video: hevc })).vf).toBe('scale_cuda=1280:720:format=yuv420p');
      expect(buildVideoPipeline(spec({ hwAccel: 'qsv', video: hevc })).vf).toBe('scale_qsv=w=1280:h=720:format=nv12');
    });

    it('never encodes HEVC in software: the CPU pipeline makes H.264', () => {
      expect(outputCodec(hevc, 'none')).toBe('h264');
      expect(outputCodec(hevc, 'vaapi')).toBe('hevc');
      expect(outputCodec(video, 'vaapi')).toBe('h264');
      const sw = buildTranscodeArgs(spec({ video: hevc }));
      expect(sw.codec).toBe('h264');
      expect(sw.hwAccel).toBe('none');
      expect(arg(sw.args, '-c:v')).toBe('libx264');
      expect(sw.args.join(' ')).not.toMatch(/hevc|x265/);
    });

    it('HEVC in MPEG-TS: the usual .ts segments, no codec tag', () => {
      const { args, codec } = buildTranscodeArgs(spec({ hwAccel: 'vaapi', video: hevc }));
      expect(codec).toBe('hevc');
      expect(arg(args, '-hls_segment_type')).toBe('mpegts');
      expect(arg(args, '-hls_segment_filename')).toBe('/transcode/sid/v0/j1/%05d.ts');
      expect(args).not.toContain('-tag:v');
    });

    it('HEVC in fMP4: init.mp4 + .m4s, absolute fragment times (frag_discont), hvc1 tag', () => {
      const { args } = buildTranscodeArgs(spec({ hwAccel: 'vaapi', video: hevc, segmentFormat: 'fmp4', startSegment: 3 }));
      expect(arg(args, '-c:v')).toBe('hevc_vaapi');
      expect(arg(args, '-tag:v')).toBe('hvc1');
      expect(arg(args, '-f')).toBe('hls');
      expect(arg(args, '-hls_segment_type')).toBe('fmp4');
      expect(arg(args, '-hls_fmp4_init_filename')).toBe(INIT_SEGMENT_FILE);
      expect(arg(args, '-hls_segment_options')).toBe('movflags=+frag_discont');
      expect(arg(args, '-hls_segment_filename')).toBe('/transcode/sid/v0/j1/%05d.m4s');
      expect(arg(args, '-start_number')).toBe('3');
      expect(arg(args, '-output_ts_offset')).toBe(String(18 + TS_BASE_OFFSET_SEC));
      expect(arg(args, '-hls_flags')).toBe('temp_file');
      // The tag is an output option of the video stream, after the encoder.
      expect(args.indexOf('-tag:v')).toBeGreaterThan(args.indexOf('-c:v'));
      // H.264 in fMP4 (fallback of an HEVC stream) is not tagged hvc1.
      const h264 = buildTranscodeArgs(spec({ video, segmentFormat: 'fmp4' })).args;
      expect(h264).not.toContain('-tag:v');
      expect(arg(h264, '-hls_segment_type')).toBe('fmp4');
    });

    it('segment file names', () => {
      expect(segmentFileName(7)).toBe('00007.ts');
      expect(segmentFileName(7, 'mpegts')).toBe('00007.ts');
      expect(segmentFileName(123, 'fmp4')).toBe('00123.m4s');
    });
  });

  it('remux: stream copy into the segment muxer with keyframe cut times', () => {
    const starts = [0, 6.214, 12.5, 18.208];
    const first = buildRemuxArgs({ input: '/m/a.mkv', outputDir: '/t/j1', startSegment: 0, segmentStarts: starts, audio, listFile: 'segments.csv' });
    expect(first).not.toContain('-ss');
    expect(arg(first, '-c:v')).toBe('copy');
    expect(arg(first, '-f')).toBe('segment');
    expect(arg(first, '-segment_format')).toBe('mpegts');
    expect(arg(first, '-segment_times')).toBe('6.114,12.4,18.108');
    expect(arg(first, '-segment_start_number')).toBe('0');
    expect(arg(first, '-segment_list')).toBe('/t/j1/segments.csv');
    expect(arg(first, '-segment_list_flags')).toBe('+live');
    expect(arg(first, '-output_ts_offset')).toBe(String(TS_BASE_OFFSET_SEC));
    expect(first.at(-1)).toBe('/t/j1/%05d.ts');

    const restart = buildRemuxArgs({ input: '/m/a.mkv', outputDir: '/t/j2', startSegment: 2, segmentStarts: starts, audio: null, listFile: 'segments.csv' });
    const i = restart.indexOf('-i');
    expect(restart.slice(i - 2, i)).toEqual(['-ss', '9.5']); // pre-seek 3s before the boundary
    expect(restart.slice(i + 2, i + 4)).toEqual(['-ss', '2.9']); // trim to 0.1s before the boundary keyframe
    expect(arg(restart, '-output_ts_offset')).toBe('22.4');
    expect(arg(restart, '-segment_times')).toBe('5.608');
    expect(arg(restart, '-segment_start_number')).toBe('2');
    expect(restart).toContain('-an');

    const last = buildRemuxArgs({ input: '/m/a.mkv', outputDir: '/t/j3', startSegment: 3, segmentStarts: starts, audio, listFile: 'segments.csv' });
    expect(last).not.toContain('-segment_times');
  });

  it('subtitle extraction maps one stream to WebVTT', () => {
    expect(buildSubtitleExtractArgs('/m/a.mkv', 3, '/t/out.vtt')).toEqual([
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...SAFE_INPUT_ARGS, '-i', 'file:/m/a.mkv', '-map', '0:3', '-c:s', 'webvtt', '-f', 'webvtt', '/t/out.vtt',
    ]);
  });

  it('every builder restricts how the media input may be opened (media-2: no manifests, no network)', () => {
    expect(SAFE_INPUT_ARGS).toEqual(['-protocol_whitelist', 'file', '-format_whitelist', 'matroska,mov,avi,mpegts,asf,flv,mpeg,mpegvideo,ogg']);
    const guarded = (args: string[], input = 'file:/m/a.mkv') => {
      const at = args.indexOf(input);
      expect(at, 'input present').toBeGreaterThan(0);
      const before = args.slice(0, at);
      const p = before.lastIndexOf('-protocol_whitelist');
      const f = before.lastIndexOf('-format_whitelist');
      expect(p, args.join(' ')).toBeGreaterThanOrEqual(0);
      expect(f, args.join(' ')).toBeGreaterThanOrEqual(0);
      expect(before[p + 1]).toBe('file');
      expect(before[f + 1]).toBe(SAFE_INPUT_ARGS[3]);
    };
    const starts = [0, 6.214, 12.5, 18.208];
    const input = 'file:/media/movies/A: B.mkv';
    guarded(buildTranscodeArgs(spec()).args, input);
    guarded(buildTranscodeArgs(spec({ startSegment: 3 })).args, input);
    guarded(buildTranscodeArgs(spec({ startSegment: 30, sourceContainer: 'ts' })).args, input);
    guarded(buildTranscodeArgs(spec({ hwAccel: 'vaapi' })).args, input);
    guarded(buildRemuxArgs({ input: '/m/a.mkv', outputDir: '/t/j1', startSegment: 0, segmentStarts: starts, audio, listFile: 'l.csv' }));
    guarded(buildRemuxArgs({ input: '/m/a.mkv', outputDir: '/t/j1', startSegment: 2, segmentStarts: starts, audio, listFile: 'l.csv' }));
    guarded(buildSubtitleExtractArgs('/m/a.mkv', 3, '/t/out.vtt'));
    guarded(buildKeyframeProbeArgs('/m/a.mkv'));
    guarded(buildStartTimeProbeArgs('/m/a.mkv'));
  });

  it('knows which stored containers are real video files', () => {
    for (const ok of ['matroska,webm', 'mov,mp4,m4a,3gp,3g2,mj2', 'mpegts', 'avi', 'asf', 'mpeg', 'ogg', 'flv', null]) expect(isSafeContainer(ok), String(ok)).toBe(true);
    for (const bad of ['dash', 'hls', 'concat', 'image2', 'tty']) expect(isSafeContainer(bad), bad).toBe(false);
  });
});
