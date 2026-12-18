import type { ClientCapabilities, HdrFormat, Platform } from '@vyntrix/contracts';

/**
 * Conservative decoding capabilities per platform — what the platform's standard player handles on devices
 * from the last ~5 years, so direct play never picks something a typical device cannot decode. The server
 * transcodes anything outside these sets. Refine per device where the platform can tell (web/TV-web:
 * `detectWebCapabilities()`; native: MediaCodec / AVFoundation queries) via `buildCapabilities` overrides.
 *
 * Codec names follow ffmpeg (`h264`, `hevc`, `vp9`, `av1`; `aac`, `ac3`, `eac3`, `opus`, `mp3`, `flac`).
 * `maxResolution` is the decode/display ceiling; the server compares it in landscape and also applies the
 * quality cap of the account's access level.
 */
export type PlatformCapabilities = Omit<ClientCapabilities, 'platform' | 'maxBitrateKbps'>;

const HD = { width: 1920, height: 1080 } as const;
const UHD = { width: 3840, height: 2160 } as const;

const APPLE_AUDIO = ['aac', 'ac3', 'eac3', 'mp3', 'flac'];
const APPLE_HDR: HdrFormat[] = ['hdr10', 'dolby_vision', 'hlg'];

export const PLATFORM_CAPABILITIES: Record<Platform, PlatformCapabilities> = {
  /**
   * Generic browser fallback (Chromium/Firefox with MSE): H.264 + VP9 in MP4/WebM, AAC/Opus/MP3/FLAC.
   * Prefer `detectWebCapabilities()`, which probes the actual browser (HEVC/AV1/HDR, native HLS on Safari).
   */
  web: {
    containers: ['mp4', 'webm'],
    videoCodecs: ['h264', 'vp9'],
    audioCodecs: ['aac', 'opus', 'mp3', 'flac'],
    maxResolution: HD,
    hdr: [],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * iPhone (AVPlayer via expo-video): MP4/MOV/TS, H.264 + HEVC (hardware since A9), Dolby Digital (Plus)
   * decoded natively. No VP9/AV1 by default (AV1 needs A17 Pro+). 1080p is plenty on a phone screen.
   */
  ios: {
    containers: ['mp4', 'mov', 'ts'],
    videoCodecs: ['h264', 'hevc'],
    audioCodecs: APPLE_AUDIO,
    maxResolution: HD,
    hdr: APPLE_HDR,
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /** iPad: as iPhone; up to the iPad Pro panel (2732×2048). */
  ipados: {
    containers: ['mp4', 'mov', 'ts'],
    videoCodecs: ['h264', 'hevc'],
    audioCodecs: APPLE_AUDIO,
    maxResolution: { width: 2732, height: 2048 },
    hdr: APPLE_HDR,
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * Android phone (ExoPlayer/Media3 via expo-video): MP4/MKV/WebM/TS, H.264 + HEVC + VP9 (hardware on
   * practically every current SoC). Dolby audio decoders are not guaranteed on phones; AV1 hardware is rare.
   */
  android: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'opus', 'mp3', 'flac'],
    maxResolution: HD,
    hdr: ['hdr10', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /** Android tablet: as the phone, up to 2560×1600 panels. */
  android_tablet: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'opus', 'mp3', 'flac'],
    maxResolution: { width: 2560, height: 1600 },
    hdr: ['hdr10', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * Android TV / Google TV (ExoPlayer): 4K H.264/HEVC/VP9, AC-3/E-AC-3 decoded or passed through to the
   * TV/AVR. Dolby Vision and AV1 depend on the device — add them via overrides when MediaCodec reports them.
   */
  android_tv: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'opus', 'mp3', 'flac'],
    maxResolution: UHD,
    hdr: ['hdr10', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * Fire TV (Fire OS, ExoPlayer): the 4K sticks/cubes decode HEVC/VP9 with HDR10, HDR10+, Dolby Vision and
   * HLG. Non-4K models: override `maxResolution` to 1080p and `hdr: []`.
   */
  fire_tv: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'opus', 'mp3', 'flac'],
    maxResolution: UHD,
    hdr: ['hdr10', 'hdr10plus', 'dolby_vision', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /** Apple TV 4K (AVPlayer): MP4/MOV/TS, H.264 + HEVC, Dolby Vision / HDR10 / HLG, Dolby audio. */
  apple_tv: {
    containers: ['mp4', 'mov', 'ts'],
    videoCodecs: ['h264', 'hevc'],
    audioCodecs: APPLE_AUDIO,
    maxResolution: UHD,
    hdr: APPLE_HDR,
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * Samsung Tizen (2018+ TVs, HTML5 video / AVPlay): 4K HEVC/VP9 with HDR10, HDR10+ and HLG (Samsung has no
   * Dolby Vision). AV1 only on 2020+ models — `detectWebCapabilities({ platform: 'tizen' })` probes it.
   */
  tizen: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'opus', 'mp3', 'flac'],
    maxResolution: UHD,
    hdr: ['hdr10', 'hdr10plus', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
  /**
   * LG webOS (4.0+ TVs): 4K HEVC/VP9 with HDR10, Dolby Vision and HLG (no HDR10+ on most models); AV1 on
   * 2020+ models (probed by `detectWebCapabilities({ platform: 'webos' })`).
   */
  webos: {
    containers: ['mp4', 'mkv', 'webm', 'ts'],
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'opus', 'mp3', 'flac'],
    maxResolution: UHD,
    hdr: ['hdr10', 'dolby_vision', 'hlg'],
    supportsHls: true,
    supportsDirectPlay: true,
  },
};
