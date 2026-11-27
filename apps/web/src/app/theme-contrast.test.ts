import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** WCAG 2 contrast of the theme's text / fill pairs, read from the CSS the app ships (no hard-coded copies). */

// jsdom gives `import.meta.url` an http: scheme; vitest provides the file paths as __dirname / __filename.
const require = createRequire(__filename);
const globals = readFileSync(path.join(__dirname, 'globals.css'), 'utf8');
const tokens = readFileSync(require.resolve('@viaucloudy/design-tokens/theme.css'), 'utf8');

function hexVars(css: string, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, value] of css.matchAll(
    new RegExp(`--${prefix}([a-z-]+):\\s*(#[0-9a-fA-F]{6})\\s*;`, 'g'),
  )) {
    out[name!] = value!;
  }
  return out;
}

const vc = hexVars(tokens, 'vc-');

/** `--color-*` of globals.css: hex literals plus `var(--vc-*)` references resolved through the design tokens. */
function colorVars(css: string): Record<string, string> {
  const out = hexVars(css, 'color-');
  for (const [, name, ref] of css.matchAll(/--color-([a-z-]+):\s*var\(--vc-([a-z-]+)\)\s*;/g)) {
    if (vc[ref!]) out[name!] = vc[ref!]!;
  }
  return out;
}

const color = colorVars(globals);

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const AA = 4.5;
const SURFACES = ['bg', 'bg-alt', 'surface', 'surface-elevated', 'surface-hover'] as const;

describe('theme contrast (WCAG AA, small text)', () => {
  it('reads the colours it checks', () => {
    for (const name of SURFACES) expect(vc[name]).toMatch(/^#/);
    expect(color['subtle']).toMatch(/^#/);
    expect(color['primary-fill']).toMatch(/^#/);
  });

  it.each(['primary-fill', 'primary-fill-hover', 'primary-fill-pressed'])(
    'white button labels on %s',
    (fill) => expect(contrast(color['on-primary']!, color[fill]!)).toBeGreaterThanOrEqual(AA),
  );

  it.each(['danger-fill', 'danger-fill-hover', 'danger-fill-pressed'])('white labels on %s', (fill) =>
    expect(contrast('#ffffff', color[fill]!)).toBeGreaterThanOrEqual(AA),
  );

  it.each(SURFACES)('subtle and muted text on %s', (surface) => {
    expect(contrast(color['subtle']!, vc[surface]!)).toBeGreaterThanOrEqual(AA);
    expect(contrast(vc['text-muted']!, vc[surface]!)).toBeGreaterThanOrEqual(AA);
  });

  it.each(['primary', 'danger'])('%s text and links on the page background', (name) => {
    expect(contrast(vc[name]!, vc['bg']!)).toBeGreaterThanOrEqual(AA);
    expect(contrast(vc[name]!, vc['surface-elevated']!)).toBeGreaterThanOrEqual(AA);
  });
});
