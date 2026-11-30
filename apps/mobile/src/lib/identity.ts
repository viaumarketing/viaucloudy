import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Dimensions, Platform } from 'react-native';
import type { ClientIdentity } from '@viaucloudy/api-client';
import type { Platform as ClientPlatform } from '@viaucloudy/contracts';
import { brand } from './brand';

/** Tablet = an iPad, or an Android device that reports itself as one (or whose short side is ≥ 600 dp). */
export function isTabletDevice(): boolean {
  if (Platform.OS === 'ios') return Platform.isPad === true;
  if (Device.deviceType === Device.DeviceType.TABLET) return true;
  if (Device.deviceType === Device.DeviceType.PHONE) return false;
  const { width, height } = Dimensions.get('screen');
  return Math.min(width, height) >= 600;
}

/** The API platform of this build: ios / ipados / android / android_tablet (web for the browser preview). */
export function clientPlatform(): ClientPlatform {
  if (Platform.OS === 'ios') return isTabletDevice() ? 'ipados' : 'ios';
  if (Platform.OS === 'android') return isTabletDevice() ? 'android_tablet' : 'android';
  return 'web';
}

export const appVersion: string =
  Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0';

/** Shown in "Manage devices": the name the owner gave the device, else its model. */
function deviceName(platform: ClientPlatform): string {
  const name = Device.deviceName?.trim() || Device.modelName?.trim();
  if (name) return name.slice(0, 100);
  switch (platform) {
    case 'ios':
      return 'iPhone';
    case 'ipados':
      return 'iPad';
    case 'android':
      return 'Android phone';
    case 'android_tablet':
      return 'Android tablet';
    default:
      return `${brand.name} for the web`;
  }
}

/** Identity sent with sign-in: platform, device name and app version (listed in "Manage devices"). */
export function clientIdentity(): ClientIdentity {
  const platform = clientPlatform();
  return { platform, deviceName: deviceName(platform), appVersion };
}
