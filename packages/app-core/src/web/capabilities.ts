import type { ClientCapabilities, HdrFormat } from '@viaucloudy/contracts';
import { buildCapabilities, type BuildCapabilitiesOptions, type Size } from '../capabilities/build';
import { PLATFORM_CAPABILITIES } from '../capabilities/profiles';

/** The browser APIs probed (injectable for tests and for TV runtimes with unusual globals). */
export interface WebMediaEnvironment {
  video?: { canPlayType(type: string): string } | null;
  /** `ManagedMediaSource` (iOS Safari 17.1+) / `MediaSource`. */
  mediaSource?: { isTypeSupported(type: string): boolean } | null;
  matchMedia?: ((query: string) => { matches: boolean }) | null;
  screen?: Size | null;
  devicePixelRatio?: number;
}

export interface DetectWebCapabilitiesOptions
  extends WebMediaEnvironment, Pick<BuildCapabilitiesOptions, 'maxBitrateKbps'> {
  /** `tizen` / `webos` for the TV web app (merged with the TV's static profile). Default `web`. */
  platform?: 'web' | 'tizen' | 'webos';
  /** Explicit ceiling, e.g. from Tizen `webapis.productinfo.isUdPanelSupported()`. */
  maxResolution?: Size;
}

const VIDEO_PROBES: Record<string, string[]> = {
  h264: ['video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="avc1.42E01E"'],
  hevc: ['video/mp4; codecs="hvc1.1.6.L120.90"', 'video/mp4; codecs="hev1.1.6.L120.90"'],
  vp9: ['video/webm; codecs="vp9"', 'video/mp4; codecs="vp09.00.40.08"'],
  av1: ['video/mp4; codecs="av01.0.08M.08"', 'video/webm; codecs="av01.0.08M.08"'],
};

const AUDIO_PROBES: Record<string, string[]> = {
  aac: ['audio/mp4; codecs="mp4a.40.2"'],
  ac3: ['audio/mp4; codecs="ac-3"'],
  eac3: ['audio/mp4; codecs="ec-3"'],
  opus: ['audio/webm; codecs="opus"', 'audio/mp4; codecs="opus"'],
  mp3: ['audio/mpeg', 'audio/mp4; codecs="mp4a.6B"'],
  flac: ['audio/flac', 'audio/mp4; codecs="flac"'],
};

/** Direct play uses the element itself (`<video src>`), so containers are probed with `canPlayType` only. */
const CONTAINER_PROBES: Record<string, string[]> = {
  mp4: ['video/mp4'],
  webm: ['video/webm'],
  mkv: ['video/x-matroska', 'video/mkv'],
  mov: ['video/quicktime'],
  ts: ['video/mp2t'],
};

/** 10-bit decoders (HEVC Main10, VP9 profile 2, AV1 10-bit) are the prerequisite for HDR10 / HLG. */
const TEN_BIT_PROBES = [
  'video/mp4; codecs="hvc1.2.4.L153.B0"',
  'video/mp4; codecs="vp09.02.50.10.01.09.16.09.01"',
  'video/mp4; codecs="av01.0.12M.10.0.110.09.16.09.0"',
];
const DOLBY_VISION_PROBES = ['video/mp4; codecs="dvh1.05.06"', 'video/mp4; codecs="dvhe.05.06"'];
const HLS_TYPES = ['application/vnd.apple.mpegurl', 'application/x-mpegURL'];

type MediaSourceLike = WebMediaEnvironment['mediaSource'];

/** Fills what the caller did not inject from the browser globals (each probed only when needed). */
function resolveEnvironment(options: WebMediaEnvironment): Required<WebMediaEnvironment> {
  const g = globalThis as typeof globalThis & {
    ManagedMediaSource?: MediaSourceLike;
    WebKitMediaSource?: MediaSourceLike;
  };
  return {
    video:
      options.video !== undefined
        ? options.video
        : typeof document !== 'undefined'
          ? document.createElement('video')
          : null,
    mediaSource:
      options.mediaSource !== undefined
        ? options.mediaSource
        : (g.ManagedMediaSource ??
          (typeof MediaSource !== 'undefined' ? MediaSource : null) ??
          g.WebKitMediaSource ??
          null),
    matchMedia:
      options.matchMedia !== undefined
        ? options.matchMedia
        : typeof matchMedia === 'function'
          ? (query) => matchMedia(query)
          : null,
    screen:
      options.screen !== undefined
        ? options.screen
        : typeof screen !== 'undefined'
          ? { width: screen.width, height: screen.height }
          : null,
    devicePixelRatio:
      options.devicePixelRatio ??
      (typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1),
  };
}

/**
 * Probes the browser (or Tizen/webOS web runtime) for what it can decode and builds the StartPlayback
 * capabilities: codecs via `MediaSource.isTypeSupported` / `video.canPlayType`, native HLS (Safari, TVs) or
 * HLS via MSE (hls.js), HDR via `matchMedia('(dynamic-range: high)')` + a 10-bit decoder, and the maximum
 * resolution from screen size × devicePixelRatio. TV runtimes report their UI resolution, not the panel's,
 * so for `tizen` / `webos` the TV profile's 4K ceiling is kept unless `maxResolution` is given.
 */
export function detectWebCapabilities(options: DetectWebCapabilitiesOptions = {}): ClientCapabilities {
  const env = resolveEnvironment(options);
  const platform = options.platform ?? 'web';
  const { video, mediaSource } = env;
  if (!video && !mediaSource)
    return buildCapabilities(platform, {
      maxResolution: options.maxResolution,
      maxBitrateKbps: options.maxBitrateKbps,
    });

  const element = (type: string) => {
    const answer = video?.canPlayType(type) ?? '';
    return answer === 'probably' || answer === 'maybe';
  };
  const mse = (type: string) => {
    try {
      return !!mediaSource?.isTypeSupported(type);
    } catch {
      return false;
    }
  };
  const decodes = (types: string[]) => types.some((t) => element(t) || mse(t));
  const pick = (probes: Record<string, string[]>, test: (types: string[]) => boolean) =>
    Object.entries(probes)
      .filter(([, types]) => test(types))
      .map(([name]) => name);

  const nativeHls = HLS_TYPES.some(element);
  const mseHls = mse('video/mp4; codecs="avc1.42E01E,mp4a.40.2"');
  const videoCodecs = pick(VIDEO_PROBES, decodes);
  const audioCodecs = pick(AUDIO_PROBES, decodes);
  const containers = pick(CONTAINER_PROBES, (types) => types.some(element));

  const hdrDisplay =
    !!env.matchMedia &&
    ['(dynamic-range: high)', '(video-dynamic-range: high)'].some((q) => env.matchMedia!(q).matches);
  const hdr: HdrFormat[] = [];
  if (hdrDisplay && decodes(TEN_BIT_PROBES)) hdr.push('hdr10', 'hlg');
  if (hdrDisplay && decodes(DOLBY_VISION_PROBES)) hdr.push('dolby_vision');

  const isTv = platform !== 'web';
  let maxResolution = options.maxResolution;
  if (!maxResolution && !isTv && env.screen && env.screen.width > 0 && env.screen.height > 0) {
    const dpr = env.devicePixelRatio > 0 ? env.devicePixelRatio : 1;
    maxResolution = { width: env.screen.width * dpr, height: env.screen.height * dpr };
  }

  const base = PLATFORM_CAPABILITIES[platform];
  return buildCapabilities(platform, {
    containers: isTv ? [...base.containers, ...containers] : containers.length ? containers : base.containers,
    videoCodecs: isTv
      ? [...base.videoCodecs, ...videoCodecs]
      : videoCodecs.length
        ? videoCodecs
        : base.videoCodecs,
    audioCodecs: isTv
      ? [...base.audioCodecs, ...audioCodecs]
      : audioCodecs.length
        ? audioCodecs
        : base.audioCodecs,
    hdr: isTv ? [...base.hdr, ...hdr] : hdr,
    maxResolution: maxResolution ?? base.maxResolution,
    supportsHls: nativeHls || mseHls,
    supportsDirectPlay: true,
    maxBitrateKbps: options.maxBitrateKbps,
  });
}
