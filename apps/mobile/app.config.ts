import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import type { BrandConfig, RuntimeBrand } from './brands/types';

/**
 * White-label Expo config. Everything that names or colours the app comes from `brands/$APP_BRAND/brand.json`
 * (default `viaucloudy`); the server comes from `EXPO_PUBLIC_SERVER_URL` (or the brand's `server.url`). Without
 * a server baked in, the app asks for the server address on first launch. See docs/APPS.md.
 *
 *   APP_BRAND=acme EXPO_PUBLIC_SERVER_URL=https://watch.acme.example eas build --profile production
 */

const BRAND_ID = (process.env.APP_BRAND ?? 'viaucloudy').trim() || 'viaucloudy';
if (!/^[a-z0-9][a-z0-9-]*$/.test(BRAND_ID))
  throw new Error(`APP_BRAND must be a folder name in brands/ (got "${BRAND_ID}")`);

const brandDir = path.join(__dirname, 'brands', BRAND_ID);
const brand = JSON.parse(readFileSync(path.join(brandDir, 'brand.json'), 'utf8')) as BrandConfig;
const asset = (relative: string) => path.relative(__dirname, path.resolve(brandDir, relative));

const version = (
  JSON.parse(readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as { version: string }
).version;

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
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error('The server URL must use https:// (or http:// on a LAN)');
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '')}`;
}

const serverUrl = bakedServerUrl();
// `extra` must not contain null: the web build's manifest inliner turns it into `{}` ("" means "none").
const runtimeBrand: Record<keyof RuntimeBrand, unknown> = {
  name: brand.name,
  colors: brand.colors,
  serverUrl: serverUrl ?? '',
  supportUrl: brand.links.support ?? '',
};

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: brand.name,
  slug: brand.slug,
  scheme: brand.scheme,
  version,
  owner: process.env.EAS_OWNER || undefined,
  orientation: 'default',
  userInterfaceStyle: 'dark',
  backgroundColor: brand.colors.background,
  icon: asset(brand.assets.icon),
  ios: {
    bundleIdentifier: brand.ios.bundleIdentifier,
    appleTeamId: brand.ios.appleTeamId,
    supportsTablet: true,
    // iPad multitasking (Split View / Slide Over) needs every orientation; phones lock to portrait at runtime.
    requireFullScreen: false,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // Self-hosted servers on the home network are often plain http (NAS IP); public servers must use https.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: `${brand.name} connects to your media server on the local network.`,
    },
  },
  android: {
    package: brand.android.package,
    adaptiveIcon: {
      foregroundImage: asset(brand.assets.adaptiveForeground),
      ...(brand.assets.adaptiveBackground
        ? { backgroundImage: asset(brand.assets.adaptiveBackground) }
        : { backgroundColor: brand.colors.adaptiveIconBackground }),
      ...(brand.assets.adaptiveMonochrome ? { monochromeImage: asset(brand.assets.adaptiveMonochrome) } : {}),
    },
    predictiveBackGestureEnabled: true,
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
  },
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: brand.assets.favicon ? asset(brand.assets.favicon) : undefined,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-web-browser',
    [
      'expo-splash-screen',
      {
        backgroundColor: brand.colors.background,
        image: asset(brand.assets.splash),
        imageWidth: 168,
        resizeMode: 'contain',
      },
    ],
    ['expo-screen-orientation', { initialOrientation: 'DEFAULT' }],
    ['expo-video', { supportsPictureInPicture: true, supportsBackgroundPlayback: false }],
    ['expo-build-properties', { android: { usesCleartextTraffic: brand.server.allowCleartextHttp } }],
  ],
  experiments: { typedRoutes: false },
  extra: {
    brandId: BRAND_ID,
    brand: runtimeBrand,
    router: {},
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
