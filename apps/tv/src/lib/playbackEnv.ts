import { buildCapabilities, type VisibilitySource } from '@viaucloudy/app-core';
import type { ClientCapabilitiesInput } from '@viaucloudy/contracts';
import { AppState, Dimensions } from 'react-native';
import { tvPlatform } from './identity';

/**
 * POST /playback/start capabilities of this TV: the platform profile (ExoPlayer on Android TV / Fire TV,
 * AVPlayer on Apple TV, both 4K capable). The TV's UI resolution says nothing about the panel (Android TV
 * renders its UI at 1080p on 4K sets), so the screen is not used to cap the stream: the profile's 4K ceiling
 * and the plan's quality cap apply. `maxQuality` lets the viewer pick a lower cap in the player.
 */
export function deviceCapabilities(maxBitrateKbps?: number): ClientCapabilitiesInput {
  const platform = tvPlatform === 'web' ? 'android_tv' : tvPlatform;
  return buildCapabilities(platform, { maxBitrateKbps });
}

/** Heartbeat when the TV goes to the launcher / screensaver. */
export const appStateVisibility: VisibilitySource = {
  subscribe(listener) {
    const subscription = AppState.addEventListener('change', (status) => listener(status === 'active'));
    return () => subscription.remove();
  },
};

export const screenSize = () => Dimensions.get('screen');
