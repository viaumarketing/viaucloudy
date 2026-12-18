import type { BrandImages } from '../types';

/**
 * In-app artwork of the brand. Metro resolves `@brand` to `brands/$APP_BRAND/index.ts` (metro.config.js), so a
 * white-label build bundles only its own images. Rendered by scripts/generate-tv-assets.mjs.
 */
const images: BrandImages = {
  /** Horizontal logo for dark surfaces (1200 × 211). */
  logo: require('./assets/logo-on-dark.png'),
  logoAspectRatio: 1200 / 211,
  /** Square mark (256 × 256). */
  mark: require('./assets/mark.png'),
};

export default images;
