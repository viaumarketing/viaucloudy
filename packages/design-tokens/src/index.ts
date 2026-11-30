/**
 * ViauCloudy design language — "night sky above the clouds".
 * A dark, cinematic UI: near-black blue canvas, glassy elevated surfaces, and a signature
 * sky-blue → violet gradient used sparingly (brand mark, focus rings, progress; filled buttons and other surfaces
 * behind white labels use the deeper `primaryFill` / `brandFill` shades so labels keep WCAG AA contrast).
 * The look is original; do not imitate other streaming brands' logos or signature colors.
 */
export const colors = {
  background: '#07090F',
  backgroundAlt: '#0B0E17',
  surface: '#111624',
  surfaceElevated: '#182033',
  surfaceHover: '#1F2940',
  overlay: 'rgba(7, 9, 15, 0.72)',
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.18)',
  /*
   * Text. Every text colour reaches WCAG AA (4.5:1) on every opaque surface from `background` to `surfaceHover`
   * (checked by test/contrast.test.ts).
   */
  text: '#F4F6FB',
  textMuted: '#A7B0C4',
  /** Tertiary text: captions, table headers, attributions (≥ 4.6:1 even on surfaceHover). */
  textSubtle: '#8891AA',

  /** Brand blue for text, links, icons, borders and rings on dark surfaces. Too light behind white labels. */
  primary: '#4C8DFF',
  primaryHover: '#6AA1FF',
  /** Pressed state of primary icons / borders (non-text; use `primary` for text). */
  primaryPressed: '#3A75E0',
  /**
   * Fills behind `onPrimary` labels (filled buttons, skip link, selected chips). White on `primary` is only
   * 3.2:1, so label-bearing fills use these deeper shades of the same hue (≥ 4.8:1).
   */
  primaryFill: '#2F6BE0',
  primaryFillHover: '#2A63D4',
  primaryFillPressed: '#2459C2',
  onPrimary: '#FFFFFF',
  /** Brand violet: gradient stop and accents (non-text). */
  secondary: '#9B6BFF',

  highlight: '#FFD166', // Top-10 numerals, "New" badges
  /** Labels on a `highlight` fill. */
  onHighlight: '#07090F',
  success: '#2BD99F',
  warning: '#FFB547',
  /** Error text, icons and borders on dark surfaces. Too light behind white labels. */
  danger: '#FF5470',
  /** Fills behind `onDanger` labels (destructive buttons): white on `danger` is only 3.1:1. */
  dangerFill: '#D6344F',
  dangerFillHover: '#CF2F4C',
  dangerFillPressed: '#C92C48',
  onDanger: '#FFFFFF',

  focusRing: '#8FB8FF', // TV focus outline must be very visible
  /** Unfilled part of progress bars; the `primary` fill stays ≥ 3:1 against it on the page background. */
  progressTrack: 'rgba(255, 255, 255, 0.2)',
} as const;

export const gradients = {
  /** Signature gradient for marks, rings and progress. White labels on it fall below AA: use `brandFill` for those. */
  brand: 'linear-gradient(135deg, #4C8DFF 0%, #9B6BFF 100%)',
  brandStops: ['#4C8DFF', '#9B6BFF'] as const,
  /** Deeper brand gradient behind `onPrimary` labels (badges, avatars, filled CTAs): ≥ 4.8:1 at every point. */
  brandFill: 'linear-gradient(135deg, #2F6BE0 0%, #7A4BE6 100%)',
  brandFillStops: ['#2F6BE0', '#7A4BE6'] as const,
  /** Lighter brand gradient for gradient-clipped headline text: ≥ 4.5:1 at every point on every surface. */
  brandText: 'linear-gradient(135deg, #6AA1FF 0%, #B38BFF 100%)',
  brandTextStops: ['#6AA1FF', '#B38BFF'] as const,
  /** Bottom fade on hero / billboard art into the page background. */
  heroFade: 'linear-gradient(180deg, rgba(7,9,15,0) 0%, rgba(7,9,15,0.55) 55%, #07090F 100%)',
  heroFadeStops: ['rgba(7,9,15,0)', 'rgba(7,9,15,0.55)', '#07090F'] as const,
  /** Left-side vignette so billboard text stays legible. */
  heroSide: 'linear-gradient(90deg, rgba(7,9,15,0.92) 0%, rgba(7,9,15,0.4) 45%, rgba(7,9,15,0) 75%)',
  cardShade: 'linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,0.85) 100%)',
} as const;

export const fonts = {
  display: '"Plus Jakarta Sans", "Inter", system-ui, sans-serif',
  body: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
  /** Google Fonts families to load on web / expo-font on native. */
  families: ['Plus Jakarta Sans:wght@500;600;700;800', 'Inter:wght@400;500;600;700'],
} as const;

/** Type scale (px). TV apps multiply by `tv.scale`. */
export const fontSizes = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 22,
  '2xl': 28,
  '3xl': 36,
  '4xl': 48,
  '5xl': 64,
} as const;

export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64, 20: 80 } as const;

export const radii = { sm: 4, md: 8, lg: 12, xl: 16, pill: 999 } as const;

export const motion = {
  fast: 120,
  base: 200,
  slow: 320,
  /** Card hover/focus zoom. */
  cardScale: 1.08,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
} as const;

/** Card artwork aspect ratios. */
export const aspect = { poster: 2 / 3, landscape: 16 / 9, hero: 16 / 9 } as const;

/** 10-foot UI (Android TV, Fire TV, Apple TV, Tizen, webOS) — designed at 1920×1080. */
export const tv = {
  designWidth: 1920,
  designHeight: 1080,
  safeAreaX: 96,
  safeAreaY: 54,
  scale: 1.5,
  focusScale: 1.1,
  focusBorderWidth: 4,
} as const;

/** Responsive breakpoints (px) for web + tablet layouts. */
export const breakpoints = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 } as const;

/** Cards per row by viewport width (horizontally scrolling title rows). */
export const rowItemsForWidth = (width: number): number =>
  width >= 1536 ? 7 : width >= 1280 ? 6 : width >= 1024 ? 5 : width >= 768 ? 4 : width >= 480 ? 3 : 2.3;

export const brand = {
  name: 'ViauCloudy',
  tagline: 'Your movies and shows, streamed from your own cloud.',
} as const;

export const tokens = { colors, gradients, fonts, fontSizes, spacing, radii, motion, aspect, tv, breakpoints, brand };
export default tokens;
