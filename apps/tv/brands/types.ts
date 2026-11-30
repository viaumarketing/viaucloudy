/** brands/<brand>/brand.json — read by app.config.ts at build time (see docs/APPS.md, "TV app"). */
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
    focusRing: string;
  };
  assets: {
    icon: string;
    splash: string;
    /** Android TV leanback banner, 320×180. */
    androidTvBanner: string;
    /** Android TV launcher icon (square). */
    androidTvIcon: string;
    /** Apple TV layered app icon (back = opaque, front = transparent logo) and Top Shelf images. */
    appleTv: {
      iconBack: string;
      iconFront: string;
      iconSmallBack: string;
      iconSmallFront: string;
      iconSmall2xBack: string;
      iconSmall2xFront: string;
      topShelf: string;
      topShelf2x: string;
      topShelfWide: string;
      topShelfWide2x: string;
    };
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
