import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import type { BrandConfig, RuntimeBrand } from './brands/types';

/**
 * White-label Expo config of the TV app (Android TV, Google TV, Fire TV, Apple TV). Everything that names or
 * colours the app comes from `brands/$APP_BRAND/brand.json` (default `viaucloudy`); the server comes from
 * `EXPO_PUBLIC_SERVER_URL` (or the brand's `server.url`). Without a server baked in, the app asks for the server
 * address on first launch (operable with the remote). See docs/APPS.md, "TV app".
 *
 *   EXPO_TV=1 APP_BRAND=acme EXPO_PUBLIC_SERVER_URL=https://watch.acme.example eas build --profile production
 *
 * `EXPO_TV=1` makes @react-native-tvos/config-tv generate TV projects (leanback launcher + banner on Android,
 * the tvOS SDK + layered icons / Top Shelf on Apple). The eas.json profiles set it.
 */

const BRAND_ID = (process.env.APP_BRAND ?? 'viaucloudy').trim() || 'viaucloudy';
if (!/^[a-z0-9][a-z0-9-]*$/.test(BRAND_ID)) throw new Error(`APP_BRAND must be a folder name in brands/ (got "${BRAND_ID}")`);

const brandDir = path.join(__dirname, 'brands', BRAND_ID);
const brand = JSON.parse(readFileSync(path.join(brandDir, 'brand.json'), 'utf8')) as BrandConfig;
/** Brand asset path relative to this project (what Expo config plugins expect). */
const asset = (relative: string) => `./${path.relative(__dirname, path.resolve(brandDir, relative)).split(path.sep).join('/')}`;

const version = (JSON.parse(readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as { version: string })
  .version;

/** Accepts "https://watch.example.com", trims slashes and a pasted "/api/v1" suffix. */
function bakedServerUrl(): string | null {
  const raw = (process.env.EXPO_PUBLIC_SERVER_URL ?? brand.server.url ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`EXPO_PUBLIC_SERVER_URL is not a URL: "${raw}"`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The server URL must use https:// (or http:// on a LAN)');
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '')}`;
}

const isTV = ['1', 'true'].includes((process.env.EXPO_TV ?? '').toLowerCase());
const runtimeBrand: RuntimeBrand = {
  name: brand.name,
  colors: brand.colors,
  serverUrl: bakedServerUrl(),
  supportUrl: brand.links.support,
};
const tvImages = brand.assets.appleTv;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: brand.name,
  slug: brand.slug,
  scheme: brand.scheme,
  version,
  owner: process.env.EAS_OWNER || undefined,
  orientation: 'landscape',
  userInterfaceStyle: 'dark',
  backgroundColor: brand.colors.background,
  icon: asset(brand.assets.icon),
  ios: {
    bundleIdentifier: brand.ios.bundleIdentifier,
    appleTeamId: brand.ios.appleTeamId,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // Self-hosted servers on the home network are often plain http (NAS IP); public servers must use https.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: `${brand.name} connects to your media server on the local network.`,
    },
  },
  android: {
    package: brand.android.package,
    // Fire TV has no Google Play services: nothing here may depend on them (no Firebase / Play Integrity).
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.ACCESS_FINE_LOCATION'],
  },
  web: {
    // Browser preview of the 10-foot UI (development and screenshots; not a shipped target).
    bundler: 'metro',
    output: 'single',
    favicon: brand.assets.favicon ? asset(brand.assets.favicon) : undefined,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    [
      'expo-splash-screen',
      {
        backgroundColor: brand.colors.background,
        image: asset(brand.assets.splash),
        imageWidth: 240,
        resizeMode: 'contain',
      },
    ],
    ['expo-video', { supportsPictureInPicture: false, supportsBackgroundPlayback: false }],
    ['expo-build-properties', { android: { usesCleartextTraffic: brand.server.allowCleartextHttp } }],
    [
      '@react-native-tvos/config-tv',
      {
        isTV,
        // Expo modules of SDK 58 build for tvOS 16.4 and later.
        tvosDeploymentTarget: '16.4',
        androidTVRequired: false,
        androidTVBanner: asset(brand.assets.androidTvBanner),
        androidTVIcon: asset(brand.assets.androidTvIcon),
        appleTVImages: {
          iconLayers: { front: asset(tvImages.iconFront), back: asset(tvImages.iconBack) },
          iconSmallLayers: { front: asset(tvImages.iconSmallFront), back: asset(tvImages.iconSmallBack) },
          iconSmall2xLayers: { front: asset(tvImages.iconSmall2xFront), back: asset(tvImages.iconSmall2xBack) },
          topShelf: asset(tvImages.topShelf),
          topShelf2x: asset(tvImages.topShelf2x),
          topShelfWide: asset(tvImages.topShelfWide),
          topShelfWide2x: asset(tvImages.topShelfWide2x),
        },
      },
    ],
  ],
  experiments: { typedRoutes: false },
  extra: {
    brandId: BRAND_ID,
    brand: runtimeBrand,
    isTV,
    router: {},
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
