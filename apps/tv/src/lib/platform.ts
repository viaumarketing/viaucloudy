import type { Platform as ClientPlatform } from '@viaucloudy/contracts';

/**
 * Which TV platform this build runs on, from what React Native / expo-device report. Pure (unit tested).
 *
 * Fire TV runs Fire OS (an Android fork without Google Play services); the server and the capability profiles
 * treat it separately (`fire_tv`: Dolby Vision / HDR10+ on the 4K sticks). Amazon devices report manufacturer
 * "Amazon" and model names starting with "AFT" (AFTMM, AFTKA, AFTKRT …).
 */
export interface DeviceFacts {
  os: string;
  isTV: boolean;
  manufacturer?: string | null;
  brand?: string | null;
  modelName?: string | null;
  modelId?: string | null;
}

export function detectTvPlatform(facts: DeviceFacts): ClientPlatform {
  if (facts.os === 'ios') return facts.isTV ? 'apple_tv' : 'ios';
  if (facts.os === 'android') {
    if (isFireTv(facts)) return 'fire_tv';
    return facts.isTV ? 'android_tv' : 'android';
  }
  return 'web';
}

/** Amazon Fire TV (not a Fire tablet, whose models start with "KF"). */
export function isFireTv(facts: Pick<DeviceFacts, 'isTV' | 'manufacturer' | 'brand' | 'modelName' | 'modelId'>): boolean {
  const amazon = `${facts.manufacturer ?? ''} ${facts.brand ?? ''}`.toLowerCase().includes('amazon');
  const fireTvModel = [facts.modelName, facts.modelId].some((model) => /^AFT[A-Z0-9]*$/i.test(model?.trim() ?? ''));
  return fireTvModel || (amazon && facts.isTV);
}

/** Human name for "Manage devices" when the device reports none. */
export function fallbackDeviceName(platform: ClientPlatform): string {
  switch (platform) {
    case 'apple_tv':
      return 'Apple TV';
    case 'fire_tv':
      return 'Fire TV';
    case 'android_tv':
      return 'Android TV';
    default:
      return 'TV app preview';
  }
}
