import {
  QUALITY_MAX_HEIGHT,
  QUALITY_ORDER,
  qualityAtMost,
  type ClientCapabilities,
  type HdrFormat,
  type Platform,
  type PlaybackMethod,
  type Quality,
} from '@viaucloudy/contracts';
import type { AudioStreamInfo, SubtitleStreamInfo } from '../../db/schema';

/**
 * Playback decision engine (pure): given what a media file contains, what the client can decode and what the
 * plan allows, choose
 *  - direct_play   — serve the original file (HTTP Range),
 *  - direct_stream — HLS remux: video copied, audio copied or transcoded to AAC,
 *  - transcode     — HLS with H.264 (8-bit yuv420p) + AAC, scaled to the quality cap, HDR tone-mapped when needed;
 *                    HEVC (8-bit Main) instead of H.264 when `hevcOutput` allows it and the client decodes HEVC in
 *                    the segment container it gets (`hevcSegmentFormat`).
 */

/** Facts about a media file (subset of `media_files`). */
export interface MediaFacts {
  path: string;
  /** ffprobe `format_name`, e.g. "matroska,webm" or "mov,mp4,m4a,3gp,3g2,mj2". */
  container: string | null;
  durationMs: number | null;
  /** Overall bitrate in bits/s. */
  bitrate: number | null;
  videoCodec: string | null;
  videoProfile: string | null;
  videoBitDepth: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  hdr: HdrFormat;
  audioStreams: AudioStreamInfo[];
  subtitleStreams: SubtitleStreamInfo[];
}

export type SubtitleChoice =
  | { kind: 'embedded'; stream: SubtitleStreamInfo }
  | { kind: 'external'; id: string }
  | null;

export interface DecisionInput {
  media: MediaFacts;
  caps: ClientCapabilities;
  planMaxQuality: Quality;
  requestedMaxQuality?: Quality | null;
  /** Selected audio stream (ffprobe index); null when the file has no audio. */
  audioStreamIndex: number | null;
  subtitle: SubtitleChoice;
  /** Disallow direct_stream (e.g. no usable keyframe index for the file) — falls through to transcode. */
  disableDirectStream?: boolean;
  /**
   * A hardware HEVC encoder may be used for transcodes (`transcoding.allowHevcOutput` with a hardware
   * accelerator configured — see `canEncodeHevc`). HEVC is never encoded in software.
   */
  hevcOutput?: boolean;
  /**
   * `transcoding.alwaysTranscode`: never direct play or remux — convert every stream, at most at `maxQuality`
   * (clients without HLS still get the original file, the only thing they can play).
   */
  alwaysTranscode?: { maxQuality: Quality } | null;
}

/** HLS segment container: MPEG-TS, or fragmented MP4 (`init.mp4` + `.m4s`), which HEVC needs on some players. */
export type HlsSegmentFormat = 'mpegts' | 'fmp4';

export interface VideoPlan {
  action: 'copy' | 'transcode';
  /** Output codec (source codec when copying). */
  codec: string;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  /** Transcode only: target video bitrate (kbit/s). Copy: source estimate. */
  bitrateKbps: number;
  /** HDR → SDR tone mapping (transcode only). */
  toneMap: boolean;
  /** ffprobe index of an image subtitle stream to burn in (transcode only). */
  burnInSubtitleIndex: number | null;
  /** Deinterlace frames flagged as interlaced (transcode only; a no-op for progressive frames). */
  deinterlace: boolean;
  /** Source facts the ffmpeg builder needs. */
  sourceCodec: string | null;
  sourceProfile: string | null;
  sourceBitDepth: number | null;
  sourceHdr: HdrFormat;
}

export interface AudioPlan {
  streamIndex: number;
  action: 'copy' | 'transcode';
  /** Output codec (source codec when copying). */
  codec: string;
  channels: number;
  bitrateKbps: number;
}

export interface PlaybackDecision {
  method: PlaybackMethod;
  /** Normalised source container (mp4, mov, mkv, webm, ts, avi ...). */
  sourceContainer: string;
  quality: Quality;
  video: VideoPlan;
  audio: AudioPlan | null;
  /** Why the file is not direct played (empty for direct_play). */
  reasons: DecisionReason[];
  /** Peak bandwidth estimate (bits/s) for the HLS master playlist. */
  bandwidthBps: number;
  /** HLS sessions: the segment container (`mpegts` unless an HEVC transcode needs fMP4 for this client). */
  hlsSegmentFormat: HlsSegmentFormat;
}

export type DecisionReason =
  | 'direct_play_unsupported'
  | 'container_unsupported'
  | 'video_codec_unsupported'
  | 'video_bit_depth_unsupported'
  | 'resolution_above_cap'
  | 'hdr_unsupported'
  | 'bitrate_above_limit'
  | 'audio_codec_unsupported'
  | 'audio_track_not_default'
  | 'subtitle_burn_in'
  | 'direct_stream_disabled'
  | 'transcode_forced';

/** The client cannot play the file: it does not support HLS and direct play is impossible. */
export class PlaybackNotSupportedError extends Error {
  override name = 'PlaybackNotSupportedError';
  constructor(readonly reasons: DecisionReason[]) {
    super(`This device cannot play this file (${reasons.join(', ')}) and does not support HLS`);
  }
}

/** Platforms whose native players can switch audio tracks inside a direct-played file (ExoPlayer, AVPlayer). */
const NATIVE_TRACK_SWITCHING: ReadonlySet<Platform> = new Set([
  'ios',
  'ipados',
  'android',
  'android_tablet',
  'android_tv',
  'fire_tv',
  'apple_tv',
]);

/** Video codecs that can be copied into MPEG-TS HLS segments. */
const HLS_VIDEO_COPY = new Set(['h264', 'hevc']);
/**
 * Players that refuse HEVC inside MPEG-TS HLS (Apple requires fMP4 for HEVC; hls.js support is spotty): for them
 * HEVC is direct played from mp4/mov or transcoded, never remuxed.
 */
const NO_HEVC_TS: ReadonlySet<Platform> = new Set(['web', 'ios', 'ipados', 'apple_tv']);
/** Sources that are typically interlaced (DVD, Blu-ray VC-1, broadcast recordings) get a deinterlacer when transcoded. */
const INTERLACED_CODECS = new Set(['mpeg2video', 'mpeg1video', 'vc1']);
const BROADCAST_CONTAINERS = new Set(['ts', 'mpeg']);
/** Audio codecs that can be copied into MPEG-TS HLS segments. */
const HLS_AUDIO_COPY = new Set(['aac', 'ac3', 'eac3', 'mp3']);
/** Accelerators whose ffmpeg encoders include HEVC (hevc_vaapi, hevc_qsv, hevc_nvenc, hevc_videotoolbox). */
const HEVC_HW_ENCODERS: ReadonlySet<string> = new Set(['vaapi', 'qsv', 'nvenc', 'videotoolbox']);
/** HEVC reaches the same quality as H.264 with roughly two thirds of the bits. */
export const HEVC_BITRATE_FACTOR = 0.67;

/** True when transcodes may be encoded to HEVC: the setting is on and a hardware accelerator with an HEVC encoder is configured. */
export function canEncodeHevc(allowHevcOutput: boolean, hwAccel: string): boolean {
  return allowHevcOutput && HEVC_HW_ENCODERS.has(hwAccel);
}

/**
 * The segment container in which this client can decode HEVC, or null when it cannot: MPEG-TS where the player
 * accepts HEVC in TS, otherwise fragmented MP4 (Apple players, browsers). The client must report HEVC and the
 * container (`ts`, or `mp4` / `mov`) in its capabilities.
 */
export function hevcSegmentFormat(caps: Pick<ClientCapabilities, 'platform' | 'videoCodecs' | 'containers'>): HlsSegmentFormat | null {
  if (!caps.videoCodecs.some((c) => normalizeVideoCodec(c) === 'hevc')) return null;
  if (!NO_HEVC_TS.has(caps.platform) && containerSupported('ts', caps.containers)) return 'mpegts';
  // fMP4 is ISO-BMFF: what plays MP4 / QuickTime files plays its fragments.
  if (containerSupported('mp4', caps.containers) || containerSupported('mov', caps.containers)) return 'fmp4';
  return null;
}

export const AAC_STEREO_KBPS = 192;

/** Transcode ladder: target video bitrate (kbit/s) by output height. */
export function ladderBitrateKbps(height: number): number {
  if (height <= 480) return 1_500;
  if (height <= 720) return 3_000;
  if (height <= 1080) return 6_000;
  if (height <= 1440) return 10_000;
  return 16_000;
}

/** 16:9 bounding box of a quality bucket, e.g. 1080p → 1920x1080. */
export function qualityBox(q: Quality): { width: number; height: number } {
  const height = QUALITY_MAX_HEIGHT[q];
  return { width: Math.round((height * 16) / 9), height };
}

/** Small tolerance so 1920x1088 or 1440x1080 still count as 1080p. */
const fitsBox = (w: number, h: number, box: { width: number; height: number }): boolean =>
  w <= box.width * 1.01 + 8 && h <= box.height * 1.01 + 8;

/** Smallest quality bucket that contains the given dimensions (2160p for anything larger). */
export function qualityForDimensions(width: number | null, height: number | null): Quality {
  if (!width || !height) return '1080p';
  for (const q of QUALITY_ORDER) if (fitsBox(width, height, qualityBox(q))) return q;
  return '2160p';
}

export function normalizeVideoCodec(codec: string | null | undefined): string {
  const c = (codec ?? '').toLowerCase();
  if (c === 'h265' || c === 'hvc1' || c === 'hev1') return 'hevc';
  if (c === 'avc' || c === 'avc1' || c === 'x264') return 'h264';
  return c;
}

export function normalizeAudioCodec(codec: string | null | undefined): string {
  const c = (codec ?? '').toLowerCase();
  if (c.startsWith('pcm_')) return 'pcm';
  if (c === 'dca') return 'dts';
  if (c === 'ec-3' || c === 'e-ac-3') return 'eac3';
  if (c === 'ac-3') return 'ac3';
  return c;
}

/** ffprobe `format_name` (+ file extension as a tie-breaker) → short container name. */
export function normalizeContainer(formatName: string | null | undefined, filePath = ''): string {
  const f = (formatName ?? '').toLowerCase();
  const ext = filePath.toLowerCase().split('.').pop() ?? '';
  if (f.includes('matroska') || f === 'webm') return ext === 'webm' ? 'webm' : 'mkv';
  if (f.includes('mp4') || f.includes('mov')) return ext === 'mov' || ext === 'qt' ? 'mov' : 'mp4';
  if (f === 'mpegts') return 'ts';
  if (f === 'asf') return 'wmv';
  if (f) return f.split(',')[0]!;
  return ext || 'unknown';
}

/** Container support with aliases (mov plays wherever mp4 does; m4v is mp4). */
export function containerSupported(container: string, clientContainers: readonly string[]): boolean {
  const set = new Set(clientContainers.map((c) => c.toLowerCase()));
  if (set.has(container)) return true;
  if (container === 'mov' && set.has('mp4')) return true;
  if (container === 'mkv' && set.has('matroska')) return true;
  if (container === 'ts' && set.has('mpegts')) return true;
  return false;
}

export function hdrSupported(hdr: HdrFormat, clientHdr: readonly HdrFormat[]): boolean {
  if (hdr === 'sdr') return true;
  if (clientHdr.includes(hdr)) return true;
  // HDR10+ streams carry static HDR10 metadata too.
  return hdr === 'hdr10plus' && clientHdr.includes('hdr10');
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** Downscale (never upscale) to fit `cap`, preserving the aspect ratio, with even dimensions. */
export function fitDimensions(width: number, height: number, cap: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.min(1, cap.width / width, cap.height / height);
  if (scale >= 1) return { width: even(width), height: even(height) };
  return { width: even(width * scale), height: even(height * scale) };
}

/** The effective resolution cap: plan quality ∩ requested quality ∩ client screen. */
export function resolutionCap(
  caps: Pick<ClientCapabilities, 'maxResolution'>,
  planMaxQuality: Quality,
  requested?: Quality | null,
): { width: number; height: number } {
  const plan = qualityBox(planMaxQuality);
  const req = requested ? qualityBox(requested) : plan;
  // Screens are compared in landscape: phones and tablets often report their portrait size (1080x2400), which
  // would otherwise force a needless 1080p → 608p transcode.
  const screenWidth = Math.max(caps.maxResolution.width, caps.maxResolution.height);
  const screenHeight = Math.min(caps.maxResolution.width, caps.maxResolution.height);
  return {
    width: Math.min(plan.width, req.width, screenWidth),
    height: Math.min(plan.height, req.height, screenHeight),
  };
}

/** The track players pick on their own: the one flagged default, else the first. */
export function defaultAudioStream(streams: readonly AudioStreamInfo[]): AudioStreamInfo | null {
  return streams.find((s) => s.isDefault) ?? streams[0] ?? null;
}

export function decidePlayback(input: DecisionInput): PlaybackDecision {
  const { media, caps } = input;
  const reasons: DecisionReason[] = [];
  const sourceContainer = normalizeContainer(media.container, media.path);
  const vcodec = normalizeVideoCodec(media.videoCodec);
  const forced = input.alwaysTranscode && caps.supportsHls ? input.alwaysTranscode : null;
  const requested = forced
    ? input.requestedMaxQuality
      ? qualityAtMost(input.requestedMaxQuality, forced.maxQuality)
      : forced.maxQuality
    : input.requestedMaxQuality;
  const cap = resolutionCap(caps, input.planMaxQuality, requested);
  const srcW = media.width ?? 0;
  const srcH = media.height ?? 0;
  const audio = input.audioStreamIndex === null ? null : (media.audioStreams.find((a) => a.index === input.audioStreamIndex) ?? null);
  const acodec = audio ? normalizeAudioCodec(audio.codec) : null;
  const clientVideo = new Set(caps.videoCodecs.map(normalizeVideoCodec));
  const clientAudio = new Set(caps.audioCodecs.map(normalizeAudioCodec));

  // --- Individual checks ------------------------------------------------------------------------------
  const containerOk = containerSupported(sourceContainer, caps.containers);
  if (!containerOk) reasons.push('container_unsupported');
  const codecOk = !!vcodec && clientVideo.has(vcodec);
  if (!codecOk) reasons.push('video_codec_unsupported');
  // 10-bit H.264 (Hi10P) has practically no hardware decoder support.
  const bitDepthOk = !(vcodec === 'h264' && (media.videoBitDepth ?? 8) > 8);
  if (!bitDepthOk) reasons.push('video_bit_depth_unsupported');
  const resolutionOk = !srcW || !srcH || fitsBox(srcW, srcH, cap);
  if (!resolutionOk) reasons.push('resolution_above_cap');
  const hdrOk = hdrSupported(media.hdr, caps.hdr);
  if (!hdrOk) reasons.push('hdr_unsupported');
  const bitrateOk = !caps.maxBitrateKbps || !media.bitrate || media.bitrate <= caps.maxBitrateKbps * 1000;
  if (!bitrateOk) reasons.push('bitrate_above_limit');
  const audioOk = !acodec || clientAudio.has(acodec);
  if (!audioOk) reasons.push('audio_codec_unsupported');
  const defaultAudio = defaultAudioStream(media.audioStreams);
  const audioIsDefault = !audio || !defaultAudio || audio.index === defaultAudio.index;
  const canSwitchTracks = NATIVE_TRACK_SWITCHING.has(caps.platform);
  if (!audioIsDefault && !canSwitchTracks) reasons.push('audio_track_not_default');
  const burnIn = input.subtitle?.kind === 'embedded' && !input.subtitle.stream.isText ? input.subtitle.stream.index : null;
  if (burnIn !== null) reasons.push('subtitle_burn_in');
  if (!caps.supportsDirectPlay) reasons.push('direct_play_unsupported');
  if (forced) reasons.push('transcode_forced');

  const videoCopyOk = codecOk && bitDepthOk && resolutionOk && hdrOk && bitrateOk && burnIn === null;
  const sourceVideo = {
    sourceCodec: media.videoCodec,
    sourceProfile: media.videoProfile,
    sourceBitDepth: media.videoBitDepth,
    sourceHdr: media.hdr,
  };
  const sourceVideoKbps = estimateSourceVideoKbps(media);

  // --- Direct play -------------------------------------------------------------------------------------
  if (!forced && caps.supportsDirectPlay && containerOk && videoCopyOk && audioOk && (audioIsDefault || canSwitchTracks)) {
    return {
      method: 'direct_play',
      sourceContainer,
      quality: qualityForDimensions(media.width, media.height),
      video: {
        action: 'copy',
        codec: vcodec,
        width: media.width,
        height: media.height,
        frameRate: media.frameRate,
        bitrateKbps: sourceVideoKbps,
        toneMap: false,
        burnInSubtitleIndex: null,
        deinterlace: false,
        ...sourceVideo,
      },
      audio: audio ? { streamIndex: audio.index, action: 'copy', codec: acodec!, channels: audio.channels, bitrateKbps: audioKbps(audio) } : null,
      reasons: [],
      bandwidthBps: media.bitrate ?? (sourceVideoKbps + (audio ? audioKbps(audio) : 0)) * 1000,
      hlsSegmentFormat: 'mpegts',
    };
  }

  if (!caps.supportsHls) throw new PlaybackNotSupportedError(reasons);

  const audioPlan = (): AudioPlan | null => {
    if (!audio) return null;
    if (acodec && clientAudio.has(acodec) && HLS_AUDIO_COPY.has(acodec)) {
      return { streamIndex: audio.index, action: 'copy', codec: acodec, channels: audio.channels, bitrateKbps: audioKbps(audio) };
    }
    return { streamIndex: audio.index, action: 'transcode', codec: 'aac', channels: 2, bitrateKbps: AAC_STEREO_KBPS };
  };

  // --- Direct stream (remux to HLS, video copied) ------------------------------------------------------
  const remuxable = HLS_VIDEO_COPY.has(vcodec) && !(vcodec === 'hevc' && NO_HEVC_TS.has(caps.platform));
  if (!forced && videoCopyOk && remuxable && !input.disableDirectStream) {
    const a = audioPlan();
    return {
      method: 'direct_stream',
      sourceContainer,
      quality: qualityForDimensions(media.width, media.height),
      video: {
        action: 'copy',
        codec: vcodec,
        width: media.width,
        height: media.height,
        frameRate: media.frameRate,
        bitrateKbps: sourceVideoKbps,
        toneMap: false,
        burnInSubtitleIndex: null,
        deinterlace: false,
        ...sourceVideo,
      },
      audio: a,
      reasons,
      bandwidthBps: Math.round((sourceVideoKbps * 1.2 + (a?.bitrateKbps ?? 0)) * 1000),
      hlsSegmentFormat: 'mpegts',
    };
  }
  if (input.disableDirectStream && videoCopyOk && remuxable) reasons.push('direct_stream_disabled');

  // --- Transcode -----------------------------------------------------------------------------------------
  const dims = srcW && srcH ? fitDimensions(srcW, srcH, cap) : fitDimensions(cap.width, cap.height, cap);
  const a = audioPlan();
  const hevcFormat = input.hevcOutput ? hevcSegmentFormat(caps) : null;
  const outCodec = hevcFormat ? 'hevc' : 'h264';
  let videoKbps = ladderBitrateKbps(dims.height);
  if (outCodec === 'hevc') videoKbps = Math.round(videoKbps * HEVC_BITRATE_FACTOR);
  // No point spending far more bits than the source has (H.264 needs ~1.5x HEVC for the same quality).
  if (sourceVideoKbps > 0) videoKbps = Math.min(videoKbps, Math.max(800, Math.round(sourceVideoKbps * 1.5)));
  if (caps.maxBitrateKbps) videoKbps = Math.min(videoKbps, Math.max(300, caps.maxBitrateKbps - (a?.bitrateKbps ?? 0)));
  return {
    method: 'transcode',
    sourceContainer,
    quality: qualityForDimensions(dims.width, dims.height),
    video: {
      action: 'transcode',
      codec: outCodec,
      width: dims.width,
      height: dims.height,
      frameRate: media.frameRate,
      bitrateKbps: videoKbps,
      // The output is 8-bit SDR (H.264 High / HEVC Main), so HDR sources are always tone-mapped once we re-encode.
      toneMap: media.hdr !== 'sdr',
      burnInSubtitleIndex: burnIn,
      deinterlace: INTERLACED_CODECS.has(vcodec) || (vcodec === 'h264' && BROADCAST_CONTAINERS.has(sourceContainer)),
      ...sourceVideo,
    },
    audio: a,
    reasons,
    // maxrate = bitrate; add container overhead.
    bandwidthBps: Math.round((videoKbps * 1.1 + (a?.bitrateKbps ?? 0)) * 1000),
    hlsSegmentFormat: hevcFormat ?? 'mpegts',
  };
}

function audioKbps(a: AudioStreamInfo): number {
  if (a.bitrate) return Math.round(a.bitrate / 1000);
  return a.channels > 2 ? 640 : 192;
}

/** Video bitrate estimate (kbit/s): overall bitrate minus the audio tracks. */
function estimateSourceVideoKbps(media: MediaFacts): number {
  if (!media.bitrate) return 0;
  const audio = media.audioStreams.reduce((sum, a) => sum + (a.bitrate ?? 0), 0);
  return Math.max(0, Math.round((media.bitrate - audio) / 1000));
}
