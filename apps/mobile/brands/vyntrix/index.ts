import type { BrandImages } from '../types';

/**
 * In-app artwork of the brand. Metro resolves `@brand` to `brands/$APP_BRAND/index.ts` (metro.config.js), so a
 * white-label build bundles only its own images.
 */
const images: BrandImages = {
  /** Horizontal logo for dark surfaces (≈ 5.7 : 1). */
  logo: require('../../../../packages/design-tokens/assets/app/logo-on-dark.png'),
  logoAspectRatio: 960 / 169,
  /** Square mark. */
  mark: require('../../../../packages/design-tokens/assets/app/mark.png'),
};

export default images;
