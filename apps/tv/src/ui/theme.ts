import { colors as tokenColors, fontSizes, gradients, motion, radii, tv } from '@viaucloudy/design-tokens';
import { Dimensions, Platform } from 'react-native';
import { brand } from '../lib/brand';

/**
 * The 10-foot design system. Every size in the app is written in design pixels of a 1920×1080 screen and goes
 * through `u()`: Apple TV lays out at 1920×1080 points (u = 1), Android TV / Fire TV at 960×540 dp (u = 0.5),
 * the browser preview at its viewport.
 */
const window = Dimensions.get('window');
export const SCALE = Math.min(window.width / tv.designWidth, window.height / tv.designHeight) || 1;

/** Design pixels (1920×1080) → layout units of this screen. */
export const u = (designPx: number): number => Math.round(designPx * SCALE * 2) / 2;

export const colors = {
  ...tokenColors,
  primary: brand.colors.primary,
  primaryFill: brand.colors.primaryFill,
  secondary: brand.colors.secondary,
  focusRing: brand.colors.focusRing,
  background: brand.colors.background,
  /** Text on focused light surfaces (the "lifted" white button style used for the primary action). */
  onLight: '#07090F',
  scrim: 'rgba(7, 9, 15, 0.86)',
  scrimSoft: 'rgba(7, 9, 15, 0.55)',
} as const;

export { gradients, motion, radii };

/** TV safe area (title-safe inset of overscanning TVs), from the design tokens. */
export const safe = { x: u(tv.safeAreaX), y: u(tv.safeAreaY) } as const;
export const focus = { scale: tv.focusScale, ring: u(tv.focusBorderWidth) } as const;

export { card, RAIL_WIDTH } from './metrics';

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  display: 'PlusJakartaSans_700Bold',
  displayHeavy: 'PlusJakartaSans_800ExtraBold',
} as const;

/** Type scale: the shared scale × `tv.scale` (readable from the couch), in design px. */
const t = (size: keyof typeof fontSizes) => fontSizes[size] * tv.scale;
export const type = {
  caption: { size: t('sm'), line: t('sm') * 1.35 },
  body: { size: t('lg'), line: t('lg') * 1.45 },
  bodyLarge: { size: t('xl'), line: t('xl') * 1.4 },
  label: { size: t('md'), line: t('md') * 1.3 },
  title: { size: t('xl'), line: t('xl') * 1.25 },
  heading: { size: t('2xl'), line: t('2xl') * 1.2 },
  display: { size: t('3xl'), line: t('3xl') * 1.15 },
  hero: { size: t('4xl'), line: t('4xl') * 1.08 },
} as const;
export type TypeVariant = keyof typeof type;

export const isWeb = Platform.OS === 'web';
