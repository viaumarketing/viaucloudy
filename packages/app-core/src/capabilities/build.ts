import type { ClientCapabilities, HdrFormat, Platform } from '@viaucloudy/contracts';
import { PLATFORM_CAPABILITIES } from './profiles';

export interface Size {
  width: number;
  height: number;
}

export interface CapabilityAdditions {
  containers?: readonly string[];
  videoCodecs?: readonly string[];
  audioCodecs?: readonly string[];
  hdr?: readonly HdrFormat[];
}

export interface BuildCapabilitiesOptions {
  /** Replace the platform's sets entirely. */
  containers?: readonly string[];
  videoCodecs?: readonly string[];
  audioCodecs?: readonly string[];
  /** HDR formats the display + decoder handle; `false` (or `[]`) for SDR displays (HDR sources get tone-mapped). */
  hdr?: readonly HdrFormat[] | false;
  /** Add to the platform's sets (e.g. the device reports an AV1 decoder or Dolby Vision). */
  add?: CapabilityAdditions;
  /** Explicit decode/display ceiling (replaces the platform's). */
  maxResolution?: Size;
  /**
   * The screen in points/dp and its pixel scale (`Dimensions.get('screen')` on React Native). Caps
   * `maxResolution` to the physical pixels, compared in landscape.
   */
  screen?: Size & { scale?: number };
  /** Bitrate ceiling ("data saver" / measured bandwidth), 200 … 1 000 000 kbps. */
  maxBitrateKbps?: number;
  supportsHls?: boolean;
  supportsDirectPlay?: boolean;
}

const uniqueLower = (...lists: Array<readonly string[] | undefined>): string[] => [
  ...new Set(
    lists
      .flatMap((list) => list ?? [])
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  ),
];

const landscape = ({ width, height }: Size): Size => ({
  width: Math.max(width, height),
  height: Math.min(width, height),
});

const clampDimension = (n: number) => Math.max(16, Math.min(16_384, Math.round(n)));

/**
 * The `capabilities` payload of POST /playback/start for a platform: its static profile (see
 * `PLATFORM_CAPABILITIES`) adjusted by what the app knows about the actual device.
 *
 *   buildCapabilities('ios', { screen: { ...Dimensions.get('screen') } })
 *   buildCapabilities('android_tv', { add: { videoCodecs: ['av1'], hdr: ['dolby_vision'] } })
 */
export function buildCapabilities(
  platform: Platform,
  options: BuildCapabilitiesOptions = {},
): ClientCapabilities {
  const base = PLATFORM_CAPABILITIES[platform];
  const add = options.add ?? {};

  let maxResolution = landscape(options.maxResolution ?? base.maxResolution);
  if (options.screen && options.screen.width > 0 && options.screen.height > 0) {
    const scale = options.screen.scale && options.screen.scale > 0 ? options.screen.scale : 1;
    const screen = landscape({ width: options.screen.width * scale, height: options.screen.height * scale });
    maxResolution = {
      width: Math.min(maxResolution.width, screen.width),
      height: Math.min(maxResolution.height, screen.height),
    };
  }

  const hdr = options.hdr === false ? [] : [...new Set([...(options.hdr ?? base.hdr), ...(add.hdr ?? [])])];
  const capabilities: ClientCapabilities = {
    platform,
    containers: uniqueLower(options.containers ?? base.containers, add.containers),
    videoCodecs: uniqueLower(options.videoCodecs ?? base.videoCodecs, add.videoCodecs),
    audioCodecs: uniqueLower(options.audioCodecs ?? base.audioCodecs, add.audioCodecs),
    maxResolution: {
      width: clampDimension(maxResolution.width),
      height: clampDimension(maxResolution.height),
    },
    hdr: hdr.filter((h) => h !== 'sdr'),
    supportsHls: options.supportsHls ?? base.supportsHls,
    supportsDirectPlay: options.supportsDirectPlay ?? base.supportsDirectPlay,
  };
  if (options.maxBitrateKbps !== undefined && Number.isFinite(options.maxBitrateKbps)) {
    capabilities.maxBitrateKbps = Math.max(200, Math.min(1_000_000, Math.round(options.maxBitrateKbps)));
  }
  return capabilities;
}
