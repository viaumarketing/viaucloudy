#!/usr/bin/env node
/**
 * Generates every ViauCloudy brand asset from code, so the logo stays consistent across web, mobile and TV:
 *
 *   - the "cloud play" mark: three cloud lobes on a flat base with a rounded play triangle cut out of the body
 *     (geometry below, in a 64-unit box);
 *   - the wordmark "ViauCloudy", outlined from Plus Jakarta Sans ExtraBold
 *     (packages/design-tokens/assets/source/text-outlines.json, made by outline-text.py), so no font is needed.
 *
 * Outputs SVG sources + PNG/ICO renders into packages/design-tokens/assets/ (shared with the native apps), the
 * Next.js metadata files in apps/web/src/app, manifest icons in apps/web/public/icons and the path constants of
 * the React <Logo> (src/components/brand/logo-paths.ts).
 *
 *   pnpm --filter @viaucloudy/web brand:assets
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const assetsDir = path.resolve(webDir, '../../packages/design-tokens/assets');

const COLORS = {
  bg: '#07090F',
  bgRaised: '#121A2E',
  text: '#F4F6FB',
  textMuted: '#A7B0C4',
  ink: '#07090F',
  brand: ['#4C8DFF', '#9B6BFF'],
  /** Brighter stops for gradient text on dark backgrounds (matches `text-brand-gradient`). */
  brandOnDark: ['#6AA1FF', '#B38BFF'],
  /** Deeper stops for gradient text on light backgrounds (≥ 4.4:1 on white). */
  brandOnLight: ['#3A75E0', '#7C4DFF'],
};

// ---- mark geometry (64 × 64 box, y down) ---------------------------------------------------------------------

const BASE_Y = 51;
const LOBES = [
  { x: 17, y: 40, r: 11 }, // left
  { x: 33, y: 30, r: 16 }, // top
  { x: 48, y: 41, r: 10 }, // right
];
const PLAY = {
  points: [
    [27, 23.5],
    [42.5, 32.5],
    [27, 41.5],
  ],
  radius: 2.2,
};

const round = (n) => Math.round(n * 1000) / 1000;
const fmt = (...nums) => nums.map(round).join(' ');

/** Upper intersection point of two circles. */
function upperIntersection(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
  const h = Math.sqrt(a.r * a.r - along * along);
  const mx = a.x + (along * dx) / d;
  const my = a.y + (along * dy) / d;
  const p1 = [mx + (h * dy) / d, my - (h * dx) / d];
  const p2 = [mx - (h * dy) / d, my + (h * dx) / d];
  return p1[1] < p2[1] ? p1 : p2;
}

/** SVG arc command around `c` from `from` to `to`, clockwise on screen. */
function arc(c, from, to) {
  const a0 = Math.atan2(from[1] - c.y, from[0] - c.x);
  const a1 = Math.atan2(to[1] - c.y, to[0] - c.x);
  const sweep = (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return `A${fmt(c.r, c.r)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${fmt(...to)}`;
}

function cloudPath() {
  const [left, top, right] = LOBES;
  const start = [left.x, BASE_Y];
  const p1 = upperIntersection(left, top);
  const p2 = upperIntersection(top, right);
  const end = [right.x, BASE_Y];
  return `M${fmt(...start)}${arc(left, start, p1)}${arc(top, p1, p2)}${arc(right, p2, end)}Z`;
}

/** Triangle with quadratic-rounded corners. */
function roundedPolygon({ points, radius }) {
  const n = points.length;
  const toward = (from, to, dist) => {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [from[0] + ((to[0] - from[0]) * dist) / len, from[1] + ((to[1] - from[1]) * dist) / len];
  };
  let d = '';
  for (let i = 0; i < n; i++) {
    const v = points[i];
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const inPt = toward(v, prev, radius);
    const outPt = toward(v, next, radius);
    d += `${i === 0 ? 'M' : 'L'}${fmt(...inPt)}Q${fmt(...v, ...outPt)}`;
  }
  return `${d}Z`;
}

const MARK_PATH = `${cloudPath()}${roundedPolygon(PLAY)}`;
/** Bounds of the cloud inside the 64 box. */
const MARK_BOUNDS = {
  x0: LOBES[0].x - LOBES[0].r,
  y0: LOBES[1].y - LOBES[1].r,
  x1: LOBES[2].x + LOBES[2].r,
  y1: BASE_Y,
};

// ---- wordmark placement ----------------------------------------------------------------------------------------

const outlines = JSON.parse(await readFile(path.join(assetsDir, 'source/text-outlines.json'), 'utf8'));
const { viau, cloudy, capHeight } = outlines.wordmark;
const WORD_ADVANCE = viau.width; // "Cloudy" starts where "Viau" ends (no kerning across the pair)
const WORD_BOUNDS = {
  x0: viau.bounds[0],
  y0: Math.min(viau.bounds[1], cloudy.bounds[1]),
  x1: WORD_ADVANCE + cloudy.bounds[2],
  y1: Math.max(viau.bounds[3], cloudy.bounds[3]),
};

/** Horizontal lockup, in mark units: cap height 22, caps centred on the cloud, 9 units gap. */
const LOCKUP = (() => {
  const scale = 22 / capHeight;
  const cloudCenterY = (MARK_BOUNDS.y0 + MARK_BOUNDS.y1) / 2;
  const baseline = cloudCenterY + 11;
  const textX = MARK_BOUNDS.x1 + 9 - WORD_BOUNDS.x0 * scale;
  const pad = 2;
  const x0 = MARK_BOUNDS.x0 - pad;
  const x1 = textX + WORD_BOUNDS.x1 * scale + pad;
  const y0 = Math.min(MARK_BOUNDS.y0, baseline + WORD_BOUNDS.y0 * scale) - pad;
  const y1 = Math.max(MARK_BOUNDS.y1, baseline + WORD_BOUNDS.y1 * scale) + pad;
  return { scale, baseline, textX, viewBox: [x0, y0, x1 - x0, y1 - y0] };
})();

// ---- SVG builders ----------------------------------------------------------------------------------------------

const gradient = (id, [from, to], [x1, y1, x2, y2]) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

const markGradient = (id) =>
  gradient(id, COLORS.brand, [MARK_BOUNDS.x0, MARK_BOUNDS.y0, MARK_BOUNDS.x1, MARK_BOUNDS.y1]);

const svgDoc = (viewBox, body, { width, height, title = 'ViauCloudy' } = {}) => {
  const [, , w, h] = viewBox;
  const size = width ? ` width="${width}" height="${height ?? round((width * h) / w)}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(round).join(' ')}"${size} role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;
};

/** The mark: gradient (default) or a flat colour. */
function markBody({ fill, gradientId = 'vc-mark' } = {}) {
  if (fill) return `<path fill="${fill}" fill-rule="evenodd" d="${MARK_PATH}"/>`;
  return `<defs>${markGradient(gradientId)}</defs><path fill="url(#${gradientId})" fill-rule="evenodd" d="${MARK_PATH}"/>`;
}

/** Wordmark at a translate/scale: "Viau" solid, "Cloudy" gradient (or both `mono`). */
function wordBody({ tone, x, y, scale, mono, idPrefix = 'vc-word' }) {
  const solid = mono ?? (tone === 'dark' ? COLORS.text : COLORS.ink);
  const stops = tone === 'dark' ? COLORS.brandOnDark : COLORS.brandOnLight;
  const cloudyFill = mono ?? `url(#${idPrefix}-grad)`;
  const defs = mono
    ? ''
    : `<defs>${gradient(`${idPrefix}-grad`, stops, [WORD_ADVANCE + cloudy.bounds[0], cloudy.bounds[1], WORD_ADVANCE + cloudy.bounds[2], cloudy.bounds[3]])}</defs>`;
  return `<g transform="translate(${fmt(x, y)}) scale(${round(scale * 100000) / 100000})">${defs}<path fill="${solid}" d="${viau.d}"/><path fill="${cloudyFill}" transform="translate(${WORD_ADVANCE} 0)" d="${cloudy.d}"/></g>`;
}

const markSvg = (opts) => svgDoc([0, 0, 64, 64], markBody(opts));

/** Mark cropped to a square around the cloud (favicons: as large as possible). */
const tightMarkViewBox = (() => {
  const w = MARK_BOUNDS.x1 - MARK_BOUNDS.x0;
  const side = w + 2;
  const cy = (MARK_BOUNDS.y0 + MARK_BOUNDS.y1) / 2;
  return [MARK_BOUNDS.x0 - 1, cy - side / 2, side, side];
})();

function lockupSvg(tone, opts = {}) {
  const body =
    markBody({ fill: opts.mono, gradientId: 'vc-lockup-mark' }) +
    wordBody({ tone, x: LOCKUP.textX, y: LOCKUP.baseline, scale: LOCKUP.scale, mono: opts.mono });
  return svgDoc(LOCKUP.viewBox, body, opts);
}

function wordmarkSvg(tone) {
  const pad = 20;
  const viewBox = [
    WORD_BOUNDS.x0 - pad,
    WORD_BOUNDS.y0 - pad,
    WORD_BOUNDS.x1 - WORD_BOUNDS.x0 + 2 * pad,
    WORD_BOUNDS.y1 - WORD_BOUNDS.y0 + 2 * pad,
  ];
  return svgDoc(viewBox, wordBody({ tone, x: 0, y: 0, scale: 1 }));
}

function stackedSvg(tone) {
  // Mark on top (scaled ×1.5), wordmark below, both centred.
  const markScale = 1.5;
  const markW = (MARK_BOUNDS.x1 - MARK_BOUNDS.x0) * markScale;
  const wordScale = LOCKUP.scale;
  const wordW = (WORD_BOUNDS.x1 - WORD_BOUNDS.x0) * wordScale;
  const width = Math.max(markW, wordW) + 8;
  const markX = (width - markW) / 2 - MARK_BOUNDS.x0 * markScale;
  const markTop = 4 - MARK_BOUNDS.y0 * markScale;
  const markBottom = markTop + MARK_BOUNDS.y1 * markScale;
  const baseline = markBottom + 12 - WORD_BOUNDS.y0 * wordScale;
  const height = baseline + WORD_BOUNDS.y1 * wordScale + 4;
  const body =
    `<g transform="translate(${fmt(markX, markTop)}) scale(${markScale})">${markBody({ gradientId: 'vc-stacked-mark' })}</g>` +
    wordBody({ tone, x: (width - wordW) / 2 - WORD_BOUNDS.x0 * wordScale, y: baseline, scale: wordScale });
  return svgDoc([0, 0, width, height], body);
}

/**
 * App icon, 1024 box. `shape`: 'rounded' (transparent corners: web/manifest "any") or 'square' (full bleed:
 * iOS applies its own mask; Android maskable keeps the mark inside the 80 % safe zone).
 */
function appIconSvg({ shape = 'rounded', markWidth = 600, size = 1024 } = {}) {
  const scale = markWidth / (MARK_BOUNDS.x1 - MARK_BOUNDS.x0);
  const cx = (MARK_BOUNDS.x0 + MARK_BOUNDS.x1) / 2;
  const cy = (MARK_BOUNDS.y0 + MARK_BOUNDS.y1) / 2;
  const tx = 512 - cx * scale;
  const ty = 524 - cy * scale;
  const rx = shape === 'rounded' ? 228 : 0;
  const body =
    `<defs>${gradient('vc-icon-bg', [COLORS.bgRaised, COLORS.bg], [0, 0, 1024, 1024])}` +
    `<radialGradient id="vc-icon-glow" cx="512" cy="470" r="460" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4C8DFF" stop-opacity="0.32"/><stop offset="0.55" stop-color="#9B6BFF" stop-opacity="0.12"/><stop offset="1" stop-color="#9B6BFF" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="1024" height="1024" rx="${rx}" fill="url(#vc-icon-bg)"/>` +
    `<rect width="1024" height="1024" rx="${rx}" fill="url(#vc-icon-glow)"/>` +
    (shape === 'rounded'
      ? `<rect x="3" y="3" width="1018" height="1018" rx="${rx - 3}" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="6"/>`
      : '') +
    `<g transform="translate(${fmt(tx, ty)}) scale(${round(scale)})">${markBody({ gradientId: 'vc-icon-mark' })}</g>`;
  return svgDoc([0, 0, 1024, 1024], body, { width: size, height: size });
}

/** 1200 × 630 Open Graph / social card. */
function ogImageSvg() {
  const W = 1200;
  const H = 630;
  const lockupWidth = 700;
  const [vx, vy, vw, vh] = LOCKUP.viewBox;
  const s = lockupWidth / vw;
  const lockupH = vh * s;
  const lx = (W - lockupWidth) / 2 - vx * s;
  const ly = 205 - lockupH / 2 - vy * s;
  const tag = outlines.tagline;
  const ts = 30 / 1000;
  const tagW = (tag.bounds[2] - tag.bounds[0]) * ts;
  const tagX = (W - tagW) / 2 - tag.bounds[0] * ts;
  const posters = Array.from({ length: 9 }, (_, i) => {
    const x = -60 + i * 150;
    const lift = Math.abs(i - 4) * 10;
    return `<rect x="${x}" y="${410 + lift}" width="132" height="198" rx="14" fill="url(#vc-og-poster)" stroke="#FFFFFF" stroke-opacity="0.07" stroke-width="2"/>`;
  }).join('');
  const body =
    `<defs>` +
    `<radialGradient id="vc-og-a" cx="180" cy="40" r="620" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4C8DFF" stop-opacity="0.34"/><stop offset="1" stop-color="#4C8DFF" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="vc-og-b" cx="1080" cy="640" r="620" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#9B6BFF" stop-opacity="0.30"/><stop offset="1" stop-color="#9B6BFF" stop-opacity="0"/></radialGradient>` +
    gradient('vc-og-poster', ['#1F2940', '#111624'], [0, 410, 0, 640]) +
    `<linearGradient id="vc-og-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.bg}" stop-opacity="0"/><stop offset="1" stop-color="${COLORS.bg}" stop-opacity="0.95"/></linearGradient>` +
    `</defs>` +
    `<rect width="${W}" height="${H}" fill="${COLORS.bg}"/>` +
    `<rect width="${W}" height="${H}" fill="url(#vc-og-a)"/>` +
    `<rect width="${W}" height="${H}" fill="url(#vc-og-b)"/>` +
    posters +
    `<rect y="400" width="${W}" height="230" fill="url(#vc-og-fade)"/>` +
    `<g transform="translate(${fmt(lx, ly)}) scale(${round(s * 1000) / 1000})">${markBody({ gradientId: 'vc-og-mark' })}${wordBody({ tone: 'dark', x: LOCKUP.textX, y: LOCKUP.baseline, scale: LOCKUP.scale, idPrefix: 'vc-og-word' })}</g>` +
    `<g transform="translate(${fmt(tagX, 322)}) scale(${ts})"><path fill="${COLORS.textMuted}" d="${tag.d}"/></g>`;
  return svgDoc([0, 0, W, H], body, {
    width: W,
    height: H,
    title: 'ViauCloudy — movies and shows, streamed from your own cloud',
  });
}

// ---- rasterising ------------------------------------------------------------------------------------------------

/** Renders `svgAt(size)` (an SVG whose width/height are `size`) to a square PNG. */
const png = (svgAt, size) =>
  sharp(Buffer.from(svgAt(size)))
    .png({ compressionLevel: 9 })
    .toBuffer();

/** ICO with embedded PNGs (supported by every current browser). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const entry = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((img) => img.data)]);
}

async function write(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  console.log('  wrote', path.relative(path.resolve(webDir, '../..'), file));
}

// ---- outputs ---------------------------------------------------------------------------------------------------

const logoDir = path.join(assetsDir, 'logo');
const iconDir = path.join(assetsDir, 'icons');
const appDir = path.join(webDir, 'src/app');
const publicIcons = path.join(webDir, 'public/icons');

const faviconAt = (size) =>
  svgDoc(tightMarkViewBox, markBody({ gradientId: 'vc-favicon' }), size ? { width: size, height: size } : {});
const roundedAt = (size) => appIconSvg({ shape: 'rounded', size });
const squareAt = (size) => appIconSvg({ shape: 'square', markWidth: 620, size });
const maskableAt = (size) => appIconSvg({ shape: 'square', markWidth: 500, size });
const favicon = faviconAt();

await write(path.join(logoDir, 'mark.svg'), markSvg());
await write(path.join(logoDir, 'mark-white.svg'), markSvg({ fill: '#FFFFFF' }));
await write(path.join(logoDir, 'mark-ink.svg'), markSvg({ fill: COLORS.ink }));
await write(path.join(logoDir, 'logo-on-dark.svg'), lockupSvg('dark'));
await write(path.join(logoDir, 'logo-on-light.svg'), lockupSvg('light'));
await write(path.join(logoDir, 'logo-white.svg'), lockupSvg('dark', { mono: '#FFFFFF' }));
await write(path.join(logoDir, 'logo-stacked-on-dark.svg'), stackedSvg('dark'));
await write(path.join(logoDir, 'logo-stacked-on-light.svg'), stackedSvg('light'));
await write(path.join(logoDir, 'wordmark-on-dark.svg'), wordmarkSvg('dark'));
await write(path.join(logoDir, 'wordmark-on-light.svg'), wordmarkSvg('light'));

await write(path.join(iconDir, 'favicon.svg'), favicon);
await write(path.join(iconDir, 'app-icon.svg'), roundedAt(1024));
await write(path.join(iconDir, 'app-icon-square.svg'), squareAt(1024));
await write(path.join(iconDir, 'app-icon-maskable.svg'), maskableAt(1024));

const faviconPngs = await Promise.all(
  [16, 32, 48].map(async (size) => ({ size, data: await png(faviconAt, size) })),
);
const icoData = ico(faviconPngs);
const renders = {
  'favicon-16.png': faviconPngs[0].data,
  'favicon-32.png': faviconPngs[1].data,
  'favicon-48.png': faviconPngs[2].data,
  'favicon.ico': icoData,
  'icon-192.png': await png(roundedAt, 192),
  'icon-512.png': await png(roundedAt, 512),
  'icon-1024.png': await png(squareAt, 1024),
  'apple-touch-icon.png': await png(squareAt, 180),
  'maskable-192.png': await png(maskableAt, 192),
  'maskable-512.png': await png(maskableAt, 512),
};
for (const [name, data] of Object.entries(renders)) await write(path.join(iconDir, name), data);

const og = ogImageSvg();
const ogPng = await sharp(Buffer.from(og)).png({ compressionLevel: 9 }).toBuffer();
await write(path.join(assetsDir, 'social/og-image.svg'), og);
await write(path.join(assetsDir, 'social/og-image.png'), ogPng);

// Next.js metadata file conventions (app/) and manifest icons (public/).
await write(path.join(appDir, 'favicon.ico'), icoData);
await write(path.join(appDir, 'icon.svg'), favicon);
await write(path.join(appDir, 'apple-icon.png'), renders['apple-touch-icon.png']);
await write(path.join(appDir, 'opengraph-image.png'), ogPng);
await write(
  path.join(appDir, 'opengraph-image.alt.txt'),
  'ViauCloudy — movies and shows, streamed from your own cloud',
);
await write(path.join(publicIcons, 'icon-192.png'), renders['icon-192.png']);
await write(path.join(publicIcons, 'icon-512.png'), renders['icon-512.png']);
await write(path.join(publicIcons, 'maskable-512.png'), renders['maskable-512.png']);

// Path constants for the React logo (keeps the web logo crisp and themeable without loading files).
const tsModule = `// Generated by scripts/generate-brand-assets.mjs — do not edit by hand.

/** The cloud-play mark in a 64 × 64 box (fill-rule evenodd: the play triangle is a cut-out). */
export const MARK_PATH = ${JSON.stringify(MARK_PATH)};
export const MARK_BOUNDS = ${JSON.stringify(MARK_BOUNDS)} as const;

/** Wordmark outlines (Plus Jakarta Sans ExtraBold, font units, baseline y = 0). */
export const WORDMARK = {
  viau: ${JSON.stringify(viau.d)},
  cloudy: ${JSON.stringify(cloudy.d)},
  /** "Cloudy" is drawn at this x offset. */
  cloudyOffset: ${WORD_ADVANCE},
  bounds: ${JSON.stringify(WORD_BOUNDS)},
  /** Gradient line across "Cloudy" (font units). */
  cloudyGradient: ${JSON.stringify([WORD_ADVANCE + cloudy.bounds[0], cloudy.bounds[1], WORD_ADVANCE + cloudy.bounds[2], cloudy.bounds[3]])},
} as const;

/** Horizontal lockup in mark units: viewBox + where the wordmark sits. */
export const LOCKUP = ${JSON.stringify({ viewBox: LOCKUP.viewBox.map(round), textX: round(LOCKUP.textX), baseline: round(LOCKUP.baseline), scale: round(LOCKUP.scale * 1e6) / 1e6 })} as const;
`;
await write(path.join(webDir, 'src/components/brand/logo-paths.ts'), tsModule);
