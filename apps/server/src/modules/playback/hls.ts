import type { AudioPlan, HlsSegmentFormat, VideoPlan } from './decision';
import { INIT_SEGMENT_FILE } from './ffmpeg-args';

/**
 * Pure HLS helpers: segment layouts (uniform for transcodes, keyframe-aligned for remuxes), VOD playlists and
 * RFC 6381 CODECS strings.
 */

export interface Segment {
  index: number;
  /** Start on the HLS timeline (seconds). */
  start: number;
  duration: number;
}

/** A trailing remainder shorter than this is merged into the previous segment. */
const MIN_TAIL_SEC = 0.5;

/**
 * Transcode layout: segments of exactly `segSec` (keyframes are forced there), the last one carrying the
 * remainder. A tiny tail (< 0.5s) is folded into the previous segment so the playlist never references a
 * segment ffmpeg might not emit.
 */
export function uniformSegments(durationSec: number, segSec: number): Segment[] {
  if (!(durationSec > 0)) return [];
  const full = Math.floor(durationSec / segSec);
  const rest = durationSec - full * segSec;
  const out: Segment[] = [];
  for (let i = 0; i < full; i++) out.push({ index: i, start: i * segSec, duration: segSec });
  if (rest >= MIN_TAIL_SEC || out.length === 0) out.push({ index: full, start: full * segSec, duration: rest });
  else out[out.length - 1]!.duration += rest;
  return out;
}

/** Keyframes closer than this to a neighbour are never used as boundaries (cut/seek tolerance, see ffmpeg-args). */
const KEYFRAME_ISOLATION_SEC = 0.3;

/**
 * Remux layout: boundaries on source keyframes, each segment at least `targetSec` long (greedy), from a sorted
 * list of keyframe times on the HLS timeline. Segment 0 always starts at 0.
 */
export function keyframeSegments(keyframes: readonly number[], durationSec: number, targetSec: number): Segment[] {
  if (!(durationSec > 0)) return [];
  const kf = [...keyframes].filter((k) => Number.isFinite(k) && k >= 0).sort((a, b) => a - b);
  const starts = [0];
  for (let i = 0; i < kf.length; i++) {
    const k = kf[i]!;
    const prevGap = i === 0 ? Infinity : k - kf[i - 1]!;
    const nextGap = i === kf.length - 1 ? Infinity : kf[i + 1]! - k;
    if (prevGap < KEYFRAME_ISOLATION_SEC || nextGap < KEYFRAME_ISOLATION_SEC) continue;
    if (k >= starts[starts.length - 1]! + targetSec && durationSec - k >= MIN_TAIL_SEC) starts.push(k);
  }
  return starts.map((start, i) => ({
    index: i,
    start,
    duration: (i + 1 < starts.length ? starts[i + 1]! : durationSec) - start,
  }));
}

export interface MediaPlaylistOptions {
  segments: readonly Segment[];
  /** Appended to every segment URI (e.g. "?token=..."). */
  query: string;
  /** Default MPEG-TS (`<n>.ts`); fMP4 adds the `init.mp4` map and lists `<n>.m4s`. */
  segmentFormat?: HlsSegmentFormat;
}

/** Full VOD media playlist (every segment listed up front → players can seek anywhere). */
export function mediaPlaylist(opts: MediaPlaylistOptions): string {
  // RFC 8216 §4.3.3.1: every EXTINF rounded to the nearest integer must be ≤ TARGETDURATION.
  const target = Math.max(1, Math.round(Math.max(0, ...opts.segments.map((s) => s.duration))));
  const fmp4 = opts.segmentFormat === 'fmp4';
  const lines = [
    '#EXTM3U',
    // fMP4 segments (EXT-X-MAP without I-frames-only) need protocol version 7 (RFC 8216 §7, Apple HLS spec).
    `#EXT-X-VERSION:${fmp4 ? 7 : 3}`,
    `#EXT-X-TARGETDURATION:${target}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
  ];
  if (fmp4) lines.push(`#EXT-X-MAP:URI="${INIT_SEGMENT_FILE}${opts.query}"`);
  const ext = fmp4 ? 'm4s' : 'ts';
  for (const s of opts.segments) {
    lines.push(`#EXTINF:${s.duration.toFixed(6)},`, `${s.index}.${ext}${opts.query}`);
  }
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}

export interface MasterPlaylistOptions {
  variantUri: string;
  bandwidthBps: number;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  codecs: string;
}

/** Single-variant master playlist. */
export function masterPlaylist(o: MasterPlaylistOptions): string {
  const attrs = [`BANDWIDTH=${Math.max(1, Math.round(o.bandwidthBps))}`];
  if (o.width && o.height) attrs.push(`RESOLUTION=${o.width}x${o.height}`);
  if (o.frameRate && o.frameRate > 0) attrs.push(`FRAME-RATE=${o.frameRate.toFixed(3)}`);
  attrs.push(`CODECS="${o.codecs}"`);
  return ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS', `#EXT-X-STREAM-INF:${attrs.join(',')}`, o.variantUri, ''].join('\n');
}

// ------------------------------------------------------------------------------------------------------------
// CODECS (RFC 6381)
// ------------------------------------------------------------------------------------------------------------

/** H.264 levels: [level_idc, max macroblocks per second, max frame size in macroblocks]. */
const H264_LEVELS: ReadonlyArray<readonly [number, number, number]> = [
  [30, 40_500, 1_620],
  [31, 108_000, 3_600],
  [32, 216_000, 5_120],
  [40, 245_760, 8_192],
  [41, 245_760, 8_192],
  [42, 522_240, 8_704],
  [50, 589_824, 22_080],
  [51, 983_040, 36_864],
  [52, 2_073_600, 36_864],
];

/** Smallest H.264 level that fits the resolution / frame rate (≥ 4.0 for HD, so the declared level is safe). */
export function h264Level(width: number | null, height: number | null, fps: number | null): number {
  const w = width ?? 1920;
  const h = height ?? 1080;
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  const rate = mbs * Math.min(Math.max(fps ?? 30, 1), 120);
  const min = h > 576 ? 40 : 30;
  for (const [level, maxRate, maxFs] of H264_LEVELS) {
    if (level >= min && mbs <= maxFs && rate <= maxRate) return level;
  }
  return 52;
}

const H264_PROFILE_IDC: Record<string, string> = {
  baseline: '4200',
  'constrained baseline': '42e0',
  main: '4d00',
  extended: '5800',
  high: '6400',
  'high 10': '6e00',
  'high 4:2:2': '7a00',
  'high 4:4:4 predictive': 'f400',
};

/** HEVC general_level_idc = level * 30. */
function hevcLevel(width: number | null, height: number | null, fps: number | null): number {
  const pixels = (width ?? 1920) * (height ?? 1080);
  const rate = pixels * (fps ?? 30);
  if (pixels <= 2_228_224 && rate <= 66_846_720) return 120; // 4.0 (1080p30)
  if (pixels <= 2_228_224) return 123; // 4.1 (1080p60)
  if (pixels <= 8_912_896 && rate <= 267_386_880) return 150; // 5.0 (2160p30)
  if (pixels <= 8_912_896) return 153; // 5.1
  return 156;
}

export function videoCodecString(video: VideoPlan): string {
  if (video.codec === 'hevc') {
    // Our HEVC transcodes are 8-bit Main; copies keep the source profile.
    const main10 = video.action === 'copy' && ((video.sourceBitDepth ?? 8) > 8 || /main ?10/i.test(video.sourceProfile ?? ''));
    return `${main10 ? 'hvc1.2.4' : 'hvc1.1.6'}.L${hevcLevel(video.width, video.height, video.frameRate)}.B0`;
  }
  const level = h264Level(video.width, video.height, video.frameRate).toString(16).padStart(2, '0');
  // Our transcodes always use High; copies keep the source profile.
  const profile = video.action === 'transcode' ? '6400' : (H264_PROFILE_IDC[(video.sourceProfile ?? 'high').toLowerCase()] ?? '6400');
  return `avc1.${profile}${level}`;
}

export function audioCodecString(audio: AudioPlan | null): string | null {
  if (!audio) return null;
  switch (audio.codec) {
    case 'ac3':
      return 'ac-3';
    case 'eac3':
      return 'ec-3';
    case 'mp3':
      return 'mp4a.40.34';
    default:
      return 'mp4a.40.2';
  }
}

export function codecsAttribute(video: VideoPlan, audio: AudioPlan | null): string {
  return [videoCodecString(video), audioCodecString(audio)].filter(Boolean).join(',');
}

/** Parses the segment muxer's csv list (`00012.ts,start,end` per completed segment) → completed indexes. */
export function parseSegmentList(csv: string): number[] {
  const out: number[] = [];
  for (const line of csv.split('\n')) {
    const m = /^(\d+)\.ts,/.exec(line.trim());
    if (m) out.push(Number(m[1]));
  }
  return out;
}

/** Parses ffmpeg `-progress` key=value output; returns the latest speed (e.g. 1.5 for "1.5x"). */
export function parseProgressSpeed(chunk: string): number | null {
  let speed: number | null = null;
  for (const m of chunk.matchAll(/speed=\s*([\d.]+)x/g)) speed = Number(m[1]);
  return speed !== null && Number.isFinite(speed) ? speed : null;
}
