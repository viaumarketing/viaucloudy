/** brands/<brand>/brand.json — read by app.config.ts at build time (see docs/APPS.md, "White-label builds"). */
export interface BrandConfig {
  name: string;
  slug: string;
  scheme: string;
  ios: { bundleIdentifier: string; appleTeamId?: string };
  android: { package: string };
  colors: {
    background: string;
    primary: string;
    primaryFill: string;
    secondary: string;
    adaptiveIconBackground: string;
  };
  assets: {
    icon: string;
    adaptiveForeground: string;
    adaptiveBackground?: string;
    adaptiveMonochrome?: string;
    splash: string;
    favicon?: string;
  };
  server: { url: string | null; allowCleartextHttp: boolean };
  links: { support: string | null };
}

/** What the running app knows about its brand (`Constants.expoConfig.extra.brand`). */
export interface RuntimeBrand {
  name: string;
  colors: BrandConfig['colors'];
  /** Server baked into this build (EXPO_PUBLIC_SERVER_URL or brand.json), null = ask on first launch. */
  serverUrl: string | null;
  supportUrl: string | null;
}

/** brands/<brand>/index.ts */
export interface BrandImages {
  /** `require()`d PNG (Metro asset id). */
  logo: number;
  logoAspectRatio: number;
  mark: number;
}
