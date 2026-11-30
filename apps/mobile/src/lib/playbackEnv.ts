import { buildCapabilities, type VisibilitySource } from '@viaucloudy/app-core';
import type { ClientCapabilitiesInput } from '@viaucloudy/contracts';
import { AppState, Dimensions } from 'react-native';
import { clientPlatform } from './identity';

/**
 * POST /playback/start capabilities of this phone / tablet: the platform profile (AVPlayer on iOS / iPadOS,
 * ExoPlayer on Android) capped to the physical screen. The server direct-plays what fits and transcodes the rest.
 */
export function deviceCapabilities(maxBitrateKbps?: number): ClientCapabilitiesInput {
  const { width, height, scale } = Dimensions.get('screen');
  return buildCapabilities(clientPlatform(), { screen: { width, height, scale }, maxBitrateKbps });
}

/** Heartbeat on backgrounding (also while Picture in Picture keeps playing). */
export const appStateVisibility: VisibilitySource = {
  subscribe(listener) {
    const subscription = AppState.addEventListener('change', (status) => listener(status === 'active'));
    return () => subscription.remove();
  },
};
