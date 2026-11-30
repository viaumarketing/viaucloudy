import { colors as tokenColors, fontSizes, gradients, radii, spacing } from '@viaucloudy/design-tokens';
import { brand } from '../lib/brand';

/**
 * The ViauCloudy design tokens for React Native, with the build's brand colours on top (white-label builds
 * recolour primary / fills / gradient; everything else keeps the tokens' AA-checked palette).
 */
export const colors = {
  ...tokenColors,
  background: brand.colors.background,
  primary: brand.colors.primary,
  primaryFill: brand.colors.primaryFill,
  secondary: brand.colors.secondary,
  /** Solid fallbacks for translucent tokens on RN surfaces. */
  scrim: 'rgba(7, 9, 15, 0.86)',
  black: '#000000',
} as const;

export const brandGradient = [brand.colors.primary, brand.colors.secondary] as const;
export const brandFillGradient =
  brand.colors.primaryFill === tokenColors.primaryFill
    ? gradients.brandFillStops
    : ([brand.colors.primaryFill, brand.colors.secondary] as const);
export const heroFade = gradients.heroFadeStops;

export { fontSizes, radii, spacing };

/** Font families loaded in the root layout (expo-google-fonts). */
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  displaySemibold: 'PlusJakartaSans_600SemiBold',
  display: 'PlusJakartaSans_700Bold',
  displayHeavy: 'PlusJakartaSans_800ExtraBold',
} as const;

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp). */
export const HIT = 44;
