import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colors, gradients } from '../src/index';

/**
 * WCAG 2.x contrast of every text / fill pair the tokens intend, plus a check that theme.css (web, tv-web) mirrors
 * src/index.ts (React Native, TV), so all clients inherit the same AA-safe values.
 */

type Rgba = { r: number; g: number; b: number; a: number };

function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color);
  if (rgba) return { r: +rgba[1]!, g: +rgba[2]!, b: +rgba[3]!, a: rgba[4] === undefined ? 1 : +rgba[4] };
  throw new Error(`unsupported colour: ${color}`);
}

/** `top` (possibly translucent) painted over `bottom` (opaque). */
function over(top: string, bottom: string): string {
  const t = parse(top);
  const b = parse(bottom);
  if (b.a !== 1) throw new Error(`backdrop must be opaque: ${bottom}`);
  const mix = (x: number, y: number) => Math.round(x * t.a + y * (1 - t.a));
  return `rgb(${mix(t.r, b.r)}, ${mix(t.g, b.g)}, ${mix(t.b, b.b)})`;
}

/** Point `t` (0..1) of a two-stop gradient, interpolated in sRGB like CSS gradients. */
function lerp(from: string, to: string, t: number): string {
  const a = parse(from);
  const b = parse(to);
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${mix(a.r, b.r)}, ${mix(a.g, b.g)}, ${mix(a.b, b.b)})`;
}

function luminance(color: string): number {
  const { r, g, b, a } = parse(color);
  if (a !== 1) throw new Error(`composite translucent colours first: ${color}`);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** WCAG AA: normal-size text and the labels of controls. */
const AA_TEXT = 4.5;
/** WCAG 1.4.11: focus indicators, progress fills and other graphics needed to understand the UI. */
const AA_NON_TEXT = 3;

type ColorName = keyof typeof colors;

/** Opaque surfaces, darkest to lightest. Every text colour must work on all of them. */
const SURFACES = [
  'background',
  'backgroundAlt',
  'surface',
  'surfaceElevated',
  'surfaceHover',
] as const satisfies ColorName[];
/** Colours used for text (body, secondary, captions, links, status messages, Top-10 numerals). */
const TEXT_COLORS = [
  'text',
  'textMuted',
  'textSubtle',
  'primary',
  'primaryHover',
  'success',
  'warning',
  'danger',
  'highlight',
] as const satisfies ColorName[];
/** Label colour → the fills it is placed on (buttons, badges, chips). */
const LABELS_ON_FILLS: Array<[ColorName, ColorName[]]> = [
  ['onPrimary', ['primaryFill', 'primaryFillHover', 'primaryFillPressed']],
  ['onDanger', ['dangerFill', 'dangerFillHover', 'dangerFillPressed']],
  ['onHighlight', ['highlight']],
];
/** Worst case artwork behind scrims: pure white. */
const WHITE = '#FFFFFF';

describe('design tokens: WCAG AA contrast', () => {
  describe.each(SURFACES)('on %s', (surface) => {
    it.each(TEXT_COLORS)('%s text reaches 4.5:1', (fg) => {
      expect(contrast(colors[fg], colors[surface])).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it.each(['focusRing', 'primary', 'secondary'] as const)(
      '%s (rings, borders, gradient stops) reaches 3:1',
      (fg) => {
        expect(contrast(colors[fg], colors[surface])).toBeGreaterThanOrEqual(AA_NON_TEXT);
      },
    );
  });

  it.each(LABELS_ON_FILLS.flatMap(([label, fills]) => fills.map((fill) => [label, fill] as const)))(
    '%s labels on %s reach 4.5:1',
    (label, fill) => {
      expect(contrast(colors[label], colors[fill])).toBeGreaterThanOrEqual(AA_TEXT);
    },
  );

  it('onPrimary labels reach 4.5:1 across the whole brandFill gradient', () => {
    const [from, to] = gradients.brandFillStops;
    for (let i = 0; i <= 20; i++) {
      expect(contrast(colors.onPrimary, lerp(from, to, i / 20)), `at ${i * 5}%`).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
  });

  it.each(SURFACES)('brandText gradient headline text reaches 4.5:1 at every point on %s', (surface) => {
    const [from, to] = gradients.brandTextStops;
    for (let i = 0; i <= 20; i++) {
      expect(contrast(lerp(from, to, i / 20), colors[surface]), `at ${i * 5}%`).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
  });

  it('keeps text legible on scrims over the brightest artwork', () => {
    // Modal / menu overlay, billboard side vignette (its opaque end) and card bottom shade.
    expect(contrast(colors.text, over(colors.overlay, WHITE))).toBeGreaterThanOrEqual(AA_TEXT);
    for (const scrim of ['rgba(7, 9, 15, 0.92)', 'rgba(0, 0, 0, 0.85)']) {
      expect(contrast(colors.text, over(scrim, WHITE))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(colors.textMuted, over(scrim, WHITE))).toBeGreaterThanOrEqual(AA_TEXT);
    }
    expect(gradients.heroSide).toContain('rgba(7,9,15,0.92) 0%');
    expect(gradients.cardShade).toContain('rgba(0,0,0,0.85) 100%');
  });

  it('progress fill stands out from its track on the page background', () => {
    const track = over(colors.progressTrack, colors.background);
    expect(contrast(colors.primary, track)).toBeGreaterThanOrEqual(AA_NON_TEXT);
  });

  it('computes WCAG ratios correctly', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
    expect(contrast(colors.onPrimary, colors.primary)).toBeLessThan(AA_TEXT); // why primaryFill exists
    expect(contrast(colors.onDanger, colors.danger)).toBeLessThan(AA_TEXT); // why dangerFill exists
  });
});

// ---- theme.css mirrors src/index.ts -------------------------------------------------------------------------

const css = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
const cssVars = new Map(
  [...css.matchAll(/--vc-([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
);

/** Token → CSS variable name where the kebab-case rule does not apply. */
const CSS_NAME: Partial<Record<ColorName, string>> = {
  background: 'bg',
  backgroundAlt: 'bg-alt',
  focusRing: 'focus',
};
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const normalize = (v: string) => v.replace(/\s+/g, '').toLowerCase();

describe('design tokens: theme.css mirrors src/index.ts', () => {
  it.each(Object.keys(colors) as ColorName[])('colors.%s', (name) => {
    const cssName = CSS_NAME[name] ?? kebab(name);
    expect(cssVars.get(cssName), `--vc-${cssName}`).toBeDefined();
    expect(normalize(cssVars.get(cssName)!)).toBe(normalize(colors[name]));
  });

  it.each(['brand', 'brandFill', 'brandText', 'heroFade', 'heroSide', 'cardShade'] as const)(
    'gradients.%s',
    (name) => {
      const cssName = `gradient-${kebab(name)}`;
      expect(cssVars.get(cssName), `--vc-${cssName}`).toBeDefined();
      expect(normalize(cssVars.get(cssName)!)).toBe(normalize(gradients[name]));
    },
  );

  it('gradient stop lists match their gradients', () => {
    for (const stop of gradients.brandStops) expect(gradients.brand).toContain(stop);
    for (const stop of gradients.brandFillStops) expect(gradients.brandFill).toContain(stop);
    for (const stop of gradients.brandTextStops) expect(gradients.brandText).toContain(stop);
    for (const stop of gradients.heroFadeStops)
      expect(normalize(gradients.heroFade)).toContain(normalize(stop));
  });
});
