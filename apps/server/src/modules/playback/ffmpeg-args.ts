import path from 'node:path';
import { SAFE_INPUT_ARGS } from '../../lib/media-input';
import type { AudioPlan, HlsSegmentFormat, VideoPlan } from './decision';

export { isSafeContainer, SAFE_DEMUXERS, SAFE_INPUT_ARGS } from '../../lib/media-input';

/**
 * Pure ffmpeg argument builders for the HLS pipelines. Everything here is deterministic and unit-tested;
 * the transcoder manager only spawns the result.
 *
 * Timeline contract (verified by tests with real ffmpeg):
 *  - The HLS timeline is the source timeline normalised to start at 0 (ffmpeg's default without -copyts).
 *  - Every output is shifted by `-output_ts_offset <segmentStart + TS_BASE_OFFSET>` so a process restarted at
 *    segment k produces exactly the timestamps a continuous run would have produced (the constant base keeps
 *    DTS positive, otherwise B-frame reordering makes the muxer shift the very first run by a few frames).
 */

export type HwAccel = 'none' | 'vaapi' | 'qsv' | 'nvenc' | 'videotoolbox';
export const TS_BASE_OFFSET_SEC = 10;

/** Containers without a seek index: input seeking may land mid-GOP, so seek earlier and trim on the output. */
const UNINDEXED_CONTAINERS = new Set(['ts', 'mpeg', 'mpegps', 'mpegvideo']);
const PREROLL_SEC = 10;

export interface FfmpegFeatures {
  /** libzimg `zscale` filter available (proper HDR → SDR tone mapping). */
  zscale: boolean;
}

export interface TranscodeJobSpec {
  input: string;
  sourceContainer: string;
  outputDir: string;
  startSegment: number;
  segmentSeconds: number;
  video: VideoPlan;
  audio: AudioPlan | null;
  hwAccel: HwAccel;
  vaapiDevice: string;
  /** transcoding.preset (x264 naming). */
  preset: string;
  features: FfmpegFeatures;
  /** HLS segment container (default MPEG-TS). fMP4 writes `init.mp4` + `%05d.m4s`. */
  segmentFormat?: HlsSegmentFormat;
}

export interface RemuxJobSpec {
  input: string;
  outputDir: string;
  startSegment: number;
  /** Segment start times (seconds, HLS timeline), index = segment number. */
  segmentStarts: number[];
  audio: AudioPlan | null;
  /** Name of the csv list the segment muxer appends completed segments to. */
  listFile: string;
}

const fmt = (n: number): string => (Math.round(n * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '') || '0';

/** ffmpeg treats "foo:bar" as a protocol; `file:` makes any absolute path safe. */
export const fileInput = (p: string): string => `file:${p}`;

const COMMON_PREFIX = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y'];

/** Seeks for a (re)start at `startSec`: accurate input seek, or pre-roll + output seek for unindexed containers. */
function seekArgs(startSec: number, container: string, input: string): string[] {
  if (startSec <= 0) return [...SAFE_INPUT_ARGS, '-i', fileInput(input)];
  if (UNINDEXED_CONTAINERS.has(container)) {
    const inSS = Math.max(0, startSec - PREROLL_SEC);
    return [...SAFE_INPUT_ARGS, ...(inSS > 0 ? ['-ss', fmt(inSS)] : []), '-i', fileInput(input), '-ss', fmt(startSec - inSS)];
  }
  return [...SAFE_INPUT_ARGS, '-ss', fmt(startSec), '-i', fileInput(input)];
}

function audioArgs(audio: AudioPlan | null): { map: string[]; codec: string[] } {
  if (!audio) return { map: [], codec: ['-an'] };
  const map = ['-map', `0:${audio.streamIndex}`];
  if (audio.action === 'copy') return { map, codec: ['-c:a', 'copy'] };
  return { map, codec: ['-c:a', 'aac', '-ac', String(audio.channels), '-b:a', `${audio.bitrateKbps}k`, '-ar', '48000'] };
}

// ------------------------------------------------------------------------------------------------------------
// Video pipelines
// ------------------------------------------------------------------------------------------------------------

export interface VideoPipeline {
  /** Options placed before `-i` (hw device / decoder). */
  inputArgs: string[];
  /** A simple `-vf` chain, or null when `filterComplex` is used. */
  vf: string | null;
  /** `-filter_complex` graph producing `[vout]` (subtitle burn-in). */
  filterComplex: string | null;
  encoderArgs: string[];
  /** The accelerator actually used (software when hw cannot apply). */
  hwAccel: HwAccel;
  /** The codec actually encoded: HEVC only with a hardware encoder, H.264 otherwise. */
  codec: 'h264' | 'hevc';
}

/** Decoders QSV can use directly (others are decoded in software and uploaded). */
const QSV_DECODERS: Record<string, string> = {
  h264: 'h264_qsv',
  hevc: 'hevc_qsv',
  av1: 'av1_qsv',
  vp9: 'vp9_qsv',
  mpeg2video: 'mpeg2_qsv',
  vc1: 'vc1_qsv',
};

const NVENC_PRESETS: Record<string, string> = { ultrafast: 'p1', superfast: 'p2', veryfast: 'p3', faster: 'p4', fast: 'p5', medium: 'p6' };
const QSV_PRESETS: Record<string, string> = { ultrafast: 'veryfast', superfast: 'veryfast', veryfast: 'veryfast', faster: 'faster', fast: 'fast', medium: 'medium' };

/** HDR (PQ/HLG) → SDR BT.709 with zscale + tonemap (hable); degraded plain conversion when zscale is missing. */
export function toneMapChain(width: number, height: number, features: FfmpegFeatures): string[] {
  if (features.zscale) {
    return [
      `zscale=w=${width}:h=${height}:t=linear:npl=100`,
      'format=gbrpf32le',
      'zscale=p=bt709',
      'tonemap=tonemap=hable:desat=0',
      'zscale=t=bt709:m=bt709:r=tv',
      'format=yuv420p',
    ];
  }
  // Software fallback without libzimg: correct size / pixel format, colours stay HDR-ish (washed out).
  return [`scale=${width}:${height}:flags=bicubic:out_color_matrix=bt709`, 'format=yuv420p'];
}

/** Deinterlaces only frames flagged as interlaced (progressive frames pass through untouched). */
export const DEINTERLACE_FILTER = 'yadif=mode=send_frame:parity=auto:deint=interlaced';

/** Software filter chain (deinterlace / scale / tone-map) ending in 8-bit yuv420p. */
function softwareChain(video: VideoPlan, features: FfmpegFeatures): string[] {
  const w = video.width ?? -2;
  const h = video.height ?? 720;
  const pre = video.deinterlace ? [DEINTERLACE_FILTER] : [];
  if (video.toneMap) return [...pre, ...toneMapChain(w, h, features)];
  const chain: string[] = [...pre];
  const needsScale = video.width !== null && video.height !== null;
  if (needsScale) chain.push(`scale=${w}:${h}:flags=bicubic`);
  chain.push('format=yuv420p');
  return chain;
}

function rateControl(kbps: number): string[] {
  return ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`];
}

/** Hardware encoder per accelerator and output codec. */
const HW_ENCODERS: Record<Exclude<HwAccel, 'none'>, Record<'h264' | 'hevc', string>> = {
  vaapi: { h264: 'h264_vaapi', hevc: 'hevc_vaapi' },
  qsv: { h264: 'h264_qsv', hevc: 'hevc_qsv' },
  nvenc: { h264: 'h264_nvenc', hevc: 'hevc_nvenc' },
  videotoolbox: { h264: 'h264_videotoolbox', hevc: 'hevc_videotoolbox' },
};

/** The codec a job encodes: the plan's HEVC only on a hardware encoder (HEVC is never encoded in software). */
export const outputCodec = (video: Pick<VideoPlan, 'codec'>, hwAccel: HwAccel): 'h264' | 'hevc' =>
  video.codec === 'hevc' && hwAccel !== 'none' ? 'hevc' : 'h264';

/**
 * Builds the decode → filter → encode part for H.264 output, or HEVC (8-bit Main) when the plan asks for it and
 * a hardware encoder is used. With hardware acceleration the frames stay on the GPU end to end unless software
 * filters are needed (tone mapping, subtitle burn-in): then the frames are decoded to system memory, filtered
 * in software and uploaded for the hardware encoder.
 */
export function buildVideoPipeline(spec: Pick<TranscodeJobSpec, 'video' | 'hwAccel' | 'vaapiDevice' | 'preset' | 'features'>): VideoPipeline {
  const { video, features } = spec;
  const codec = outputCodec(video, spec.hwAccel);
  // H.264 High; HEVC Main (8-bit: every pipeline below ends in nv12 / yuv420p).
  const profile = codec === 'hevc' ? 'main' : 'high';
  const w = video.width ?? -2;
  const h = video.height ?? 720;
  const needsSoftwareFilters = video.toneMap || video.burnInSubtitleIndex !== null || video.deinterlace;
  const sw = softwareChain(video, features);
  const srcCodec = (video.sourceCodec ?? '').toLowerCase();

  /** Wraps a filter chain with the burn-in overlay when requested. `tail` runs after the overlay (hw upload). */
  const graph = (chain: string[], tail: string[]): Pick<VideoPipeline, 'vf' | 'filterComplex'> => {
    if (video.burnInSubtitleIndex === null) return { vf: [...chain, ...tail].join(','), filterComplex: null };
    const si = video.burnInSubtitleIndex;
    // Image subtitles are rendered on a canvas the size of the source video: scale it like the video.
    const subScale = video.width !== null && video.height !== null ? `scale=${w}:${h},` : '';
    const post = ['format=yuv420p', ...tail].join(',');
    return {
      vf: null,
      filterComplex: `[0:V:0]${chain.length ? chain.join(',') : 'null'}[base];[0:${si}]${subScale}format=yuva420p[sub];[base][sub]overlay=eof_action=pass:repeatlast=0,${post}[vout]`,
    };
  };

  switch (spec.hwAccel) {
    case 'vaapi': {
      const encoderArgs = ['-c:v', HW_ENCODERS.vaapi[codec], '-profile:v', profile, ...rateControl(video.bitrateKbps)];
      if (!needsSoftwareFilters) {
        return {
          inputArgs: ['-hwaccel', 'vaapi', '-hwaccel_device', spec.vaapiDevice, '-hwaccel_output_format', 'vaapi'],
          vf: `scale_vaapi=w=${w}:h=${h}:format=nv12`,
          filterComplex: null,
          encoderArgs,
          hwAccel: 'vaapi',
          codec,
        };
      }
      return {
        inputArgs: ['-init_hw_device', `vaapi=va:${spec.vaapiDevice}`, '-filter_hw_device', 'va', '-hwaccel', 'vaapi', '-hwaccel_device', 'va'],
        ...graph(sw.filter((f) => f !== 'format=yuv420p'), ['format=nv12', 'hwupload']),
        encoderArgs,
        hwAccel: 'vaapi',
        codec,
      };
    }
    case 'qsv': {
      const encoderArgs = [
        '-c:v', HW_ENCODERS.qsv[codec],
        '-preset', QSV_PRESETS[spec.preset] ?? 'veryfast',
        '-profile:v', profile,
        '-forced_idr', '1',
        ...rateControl(video.bitrateKbps),
      ];
      const device = ['-init_hw_device', `vaapi=va:${spec.vaapiDevice}`, '-init_hw_device', 'qsv=qs@va', '-filter_hw_device', 'qs'];
      const decoder = QSV_DECODERS[srcCodec];
      if (!needsSoftwareFilters && decoder) {
        return {
          inputArgs: [...device, '-hwaccel', 'qsv', '-hwaccel_device', 'qs', '-hwaccel_output_format', 'qsv', '-c:v', decoder],
          vf: `scale_qsv=w=${w}:h=${h}:format=nv12`,
          filterComplex: null,
          encoderArgs,
          hwAccel: 'qsv',
          codec,
        };
      }
      return {
        inputArgs: device,
        ...graph(sw.filter((f) => f !== 'format=yuv420p'), ['format=nv12', 'hwupload=extra_hw_frames=64', 'format=qsv']),
        encoderArgs,
        hwAccel: 'qsv',
        codec,
      };
    }
    case 'nvenc': {
      const encoderArgs = [
        '-c:v', HW_ENCODERS.nvenc[codec],
        '-preset', NVENC_PRESETS[spec.preset] ?? 'p4',
        '-profile:v', profile,
        '-rc', 'vbr',
        '-forced-idr', '1',
        ...rateControl(video.bitrateKbps),
      ];
      if (!needsSoftwareFilters) {
        return {
          inputArgs: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'],
          vf: `scale_cuda=${w}:${h}:format=yuv420p`,
          filterComplex: null,
          encoderArgs,
          hwAccel: 'nvenc',
          codec,
        };
      }
      // NVENC accepts system-memory frames: decode on the GPU, filter in software.
      return { inputArgs: ['-hwaccel', 'cuda'], ...graph(sw, []), encoderArgs, hwAccel: 'nvenc', codec };
    }
    case 'videotoolbox': {
      return {
        inputArgs: ['-hwaccel', 'videotoolbox'],
        ...graph(sw, []),
        encoderArgs: [
          '-c:v', HW_ENCODERS.videotoolbox[codec],
          '-profile:v', profile,
          // VideoToolbox may fall back to Apple's software encoder for H.264, never for HEVC.
          '-allow_sw', codec === 'hevc' ? '0' : '1',
          '-b:v', `${video.bitrateKbps}k`,
        ],
        hwAccel: 'videotoolbox',
        codec,
      };
    }
    default:
      return {
        inputArgs: [],
        ...graph(sw, []),
        encoderArgs: [
          '-c:v', 'libx264',
          '-preset', spec.preset,
          '-profile:v', 'high',
          // Capped CRF: constant quality, never above the ladder bitrate.
          '-crf', '23',
          '-maxrate', `${video.bitrateKbps}k`,
          '-bufsize', `${video.bitrateKbps * 2}k`,
          '-sc_threshold', '0',
        ],
        hwAccel: 'none',
        codec: 'h264',
      };
  }
}

/** File name of segment `index` for a segment container. */
export const segmentFileName = (index: number, format: HlsSegmentFormat = 'mpegts'): string =>
  `${String(index).padStart(5, '0')}.${format === 'fmp4' ? 'm4s' : 'ts'}`;
/** fMP4 initialization segment (ftyp + moov) written next to the segments. */
export const INIT_SEGMENT_FILE = 'init.mp4';

/**
 * HLS transcode: H.264 (or hardware HEVC) + AAC segments written by ffmpeg's hls muxer into `outputDir`
 * (temp_file: a segment only appears once complete). Keyframes are forced on every segment boundary so a
 * restart at segment k (`-ss k*segSec -start_number k`) yields the same boundaries as a continuous run.
 *  - MPEG-TS: `%05d.ts`.
 *  - fMP4: `init.mp4` + `%05d.m4s`. `frag_discont` makes every fragment carry its absolute decode time (tfdt)
 *    instead of one relative to the process start, so restarted output lines up with the playlist exactly like
 *    TS does, and every restart writes the same init segment (no edit list offset). HEVC is tagged `hvc1`
 *    (parameter sets in the init segment), which Apple players require.
 */
export function buildTranscodeArgs(spec: TranscodeJobSpec): { args: string[]; hwAccel: HwAccel; codec: 'h264' | 'hevc' } {
  const start = spec.startSegment * spec.segmentSeconds;
  const pipeline = buildVideoPipeline(spec);
  const audio = audioArgs(spec.audio);
  const args = [...COMMON_PREFIX, ...pipeline.inputArgs, ...seekArgs(start, spec.sourceContainer, spec.input)];
  if (pipeline.filterComplex) {
    args.push('-filter_complex', pipeline.filterComplex, '-map', '[vout]');
  } else {
    args.push('-map', '0:V:0');
    if (pipeline.vf) args.push('-vf', pipeline.vf);
  }
  args.push(...audio.map, '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
  args.push(...pipeline.encoderArgs);
  const fmp4 = spec.segmentFormat === 'fmp4';
  if (fmp4 && pipeline.codec === 'hevc') args.push('-tag:v', 'hvc1');
  args.push('-force_key_frames', `expr:gte(t,n_forced*${spec.segmentSeconds})`);
  args.push(...audio.codec);
  args.push('-max_muxing_queue_size', '2048', '-output_ts_offset', fmt(start + TS_BASE_OFFSET_SEC));
  args.push('-f', 'hls', '-hls_time', String(spec.segmentSeconds));
  if (fmp4) {
    args.push('-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', INIT_SEGMENT_FILE, '-hls_segment_options', 'movflags=+frag_discont');
  } else {
    args.push('-hls_segment_type', 'mpegts');
  }
  args.push(
    '-hls_list_size', '0',
    '-hls_flags', 'temp_file',
    '-start_number', String(spec.startSegment),
    '-hls_segment_filename', path.join(spec.outputDir, fmp4 ? '%05d.m4s' : '%05d.ts'),
    path.join(spec.outputDir, 'ffmpeg.m3u8'),
  );
  return { args, hwAccel: pipeline.hwAccel, codec: pipeline.codec };
}

/** How far before a boundary keyframe the segment muxer cut times / restart origin are placed (seconds). */
export const REMUX_CUT_MARGIN_SEC = 0.1;
/** Remux restarts pre-seek this far before the boundary, then trim with an output seek (copy starts at a keyframe). */
const REMUX_PRESEEK_SEC = 3;

/**
 * HLS direct stream: the video is copied, so segments must start on source keyframes. Boundaries come from the
 * file's keyframe index (see hls.ts); the segment muxer cuts at the first keyframe at/after each `-segment_times`
 * entry. Those times are relative to the first video packet of the process, i.e. the boundary keyframe the
 * process (re)started on — boundaries are chosen ≥ 0.3s away from neighbouring keyframes, so placing cuts
 * `REMUX_CUT_MARGIN_SEC` early is unambiguous. A restart pre-seeks a few seconds earlier and trims with an output
 * `-ss`, so stream copy always starts exactly on the boundary keyframe even with sparse seek indexes.
 * Completed segments are appended to the csv `listFile` (+live).
 */
export function buildRemuxArgs(spec: RemuxJobSpec): string[] {
  const k = spec.startSegment;
  const b = spec.segmentStarts;
  const startSec = b[k] ?? 0;
  const args = [...COMMON_PREFIX];
  let origin = 0;
  if (k > 0) {
    origin = startSec - REMUX_CUT_MARGIN_SEC;
    const inSS = Math.max(0, startSec - REMUX_PRESEEK_SEC);
    args.push(...SAFE_INPUT_ARGS);
    if (inSS > 0) args.push('-ss', fmt(inSS));
    args.push('-i', fileInput(spec.input), '-ss', fmt(origin - inSS));
  } else {
    args.push(...SAFE_INPUT_ARGS, '-i', fileInput(spec.input));
  }
  const audio = audioArgs(spec.audio);
  args.push('-map', '0:V:0', ...audio.map, '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
  args.push('-c:v', 'copy', ...audio.codec);
  args.push('-max_muxing_queue_size', '2048', '-output_ts_offset', fmt(origin + TS_BASE_OFFSET_SEC));
  args.push('-f', 'segment', '-segment_format', 'mpegts');
  const cuts = b.slice(k + 1).map((t) => fmt(Math.max(0.001, t - startSec - REMUX_CUT_MARGIN_SEC)));
  if (cuts.length) args.push('-segment_times', cuts.join(','));
  args.push(
    '-segment_start_number', String(k),
    '-segment_list', path.join(spec.outputDir, spec.listFile),
    '-segment_list_type', 'csv',
    '-segment_list_flags', '+live',
    path.join(spec.outputDir, '%05d.ts'),
  );
  return args;
}

/** Extract one embedded text subtitle stream as WebVTT. */
export function buildSubtitleExtractArgs(input: string, streamIndex: number, output: string): string[] {
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...SAFE_INPUT_ARGS, '-i', fileInput(input), '-map', `0:${streamIndex}`, '-c:s', 'webvtt', '-f', 'webvtt', output];
}

/** Video keyframe timestamps (demux only, no decoding): csv lines `pts_time,flags`. */
export function buildKeyframeProbeArgs(input: string): string[] {
  return ['-v', 'error', ...SAFE_INPUT_ARGS, '-select_streams', 'V:0', '-show_entries', 'packet=pts_time,dts_time,flags', '-of', 'csv=p=0', fileInput(input)];
}

export function buildStartTimeProbeArgs(input: string): string[] {
  return ['-v', 'error', ...SAFE_INPUT_ARGS, '-show_entries', 'format=start_time,duration', '-of', 'json', fileInput(input)];
}
