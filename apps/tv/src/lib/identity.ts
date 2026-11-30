import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import type { ClientIdentity } from '@viaucloudy/api-client';
import type { Platform as ClientPlatform } from '@viaucloudy/contracts';
import { detectTvPlatform, fallbackDeviceName } from './platform';

/** android_tv / fire_tv / apple_tv (web for the browser preview). */
export const tvPlatform: ClientPlatform = detectTvPlatform({
  os: Platform.OS,
  isTV: Platform.isTV,
  manufacturer: Device.manufacturer,
  brand: Device.brand,
  modelName: Device.modelName,
  modelId: Platform.OS === 'ios' ? Device.modelId : null,
});

export const isAppleTV = tvPlatform === 'apple_tv';
export const isFireTV = tvPlatform === 'fire_tv';

export const appVersion: string = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0';
export const buildNumber: string | null = Application.nativeBuildVersion ?? null;

/** Shown in "Manage devices" and on the activation page: the name the owner gave the TV, else its model. */
function deviceName(): string {
  const name = Device.deviceName?.trim() || Device.modelName?.trim();
  return name ? name.slice(0, 100) : fallbackDeviceName(tvPlatform);
}

/** Identity sent with sign-in and the device code request. */
export function clientIdentity(): ClientIdentity {
  return { platform: tvPlatform, deviceName: deviceName(), appVersion };
}
