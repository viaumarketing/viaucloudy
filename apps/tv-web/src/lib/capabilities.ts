import type { ClientCapabilitiesInput } from '@viaucloudy/contracts';
import { detectWebCapabilities } from '@viaucloudy/app-core/web';
import { isUhdPanel, runtime as currentRuntime, type TvRuntime } from '../platform/runtime';

const FULL_HD = { width: 1920, height: 1080 };

/**
 * What `POST /playback/start` is told this TV can play.
 *
 * - **Tizen / webOS**: app-core's TV capability profile (`PLATFORM_CAPABILITIES.tizen` / `.webos`: 4K HEVC / VP9,
 *   HDR10 (+ HDR10+ on Samsung, Dolby Vision on LG), AC-3 / E-AC-3, MKV direct play) merged with what the engine
 *   reports (`detectWebCapabilities({ platform })` probes MSE / `canPlayType`, e.g. AV1 on 2020+ models). The 4K
 *   ceiling is lowered to 1080p on Full HD panels (Tizen `isUdPanelSupported()`, webOS `deviceInfo.uhd`).
 * - **Browser preview**: what this browser decodes (`detectWebCapabilities()`), so the server transcodes anything
 *   a desktop browser cannot play.
 */
export function playbackCapabilities(rt: TvRuntime = currentRuntime): ClientCapabilitiesInput {
  if (rt === 'browser') return detectWebCapabilities();
  const uhd = isUhdPanel(rt);
  return detectWebCapabilities({ platform: rt, ...(uhd === false ? { maxResolution: FULL_HD } : {}) });
}
