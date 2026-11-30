import type { VisibilitySource } from '@viaucloudy/app-core';
import { detectWebCapabilities, documentVisibility } from '@viaucloudy/app-core/web';
import type { ClientCapabilitiesInput } from '@viaucloudy/contracts';

/**
 * Browser preview of the phone app: expo-video's web player is a plain `<video>` element without an HLS
 * library, so HLS is only offered where the browser plays it natively (Safari). Elsewhere the server
 * direct-plays what the browser decodes, or explains that the title needs the native app.
 */
export function deviceCapabilities(maxBitrateKbps?: number): ClientCapabilitiesInput {
  const capabilities = detectWebCapabilities();
  const nativeHls =
    typeof document !== 'undefined' &&
    document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
  return {
    ...capabilities,
    supportsHls: nativeHls,
    ...(maxBitrateKbps ? { maxBitrateKbps } : {}),
  };
}

export const appStateVisibility: VisibilitySource = documentVisibility;
