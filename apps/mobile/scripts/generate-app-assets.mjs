#!/usr/bin/env node
/**
 * Renders the native app icons, Android adaptive icon layers, splash icon and in-app logo PNGs of the default
 * ViauCloudy brand from the shared SVG sources in packages/design-tokens/assets (logo/mark.svg,
 * logo/logo-on-dark.svg, icons/app-icon-square.svg). Output: packages/design-tokens/assets/app/.
 *
 *   pnpm --filter @viaucloudy/mobile brand:assets
 *
 * A white-label brand ships its own PNGs in apps/mobile/brands/<brand>/ (see docs/APPS.md); this script only
 * builds the ViauCloudy defaults.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(here, '../../../packages/design-tokens/assets');
const outDir = path.join(assetsDir, 'app');

const BG = '#07090F';
const BG_RAISED = '#121A2E';
const BRAND = ['#4C8DFF', '#9B6BFF'];

const read = (rel) => readFile(path.join(assetsDir, rel), 'utf8');

/** The mark's path (64 × 64 box, evenodd: the play triangle is a cut-out) and its bounds. */
async function markGeometry() {
  const svg = await read('logo/mark.svg');
  const d = /<path[^>]*\sd="([^"]+)"/.exec(svg)?.[1];
  if (!d) throw new Error('logo/mark.svg: no path found');
  return { d, x0: 6, y0: 14, x1: 58, y1: 51 };
}

/** The mark centred in a `size` square, `fraction` of the side wide. */
function markSvg({ d, x0, y0, x1, y1 }, { size, fraction, fill, background }) {
  const w = x1 - x0;
  const h = y1 - y0;
  const scale = (size * fraction) / Math.max(w, h);
  const tx = size / 2 - ((x0 + x1) / 2) * scale;
  const ty = size / 2 - ((y0 + y1) / 2) * scale;
  const gradient =
    fill === 'gradient'
      ? `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"><stop offset="0" stop-color="${BRAND[0]}"/><stop offset="1" stop-color="${BRAND[1]}"/></linearGradient></defs>`
      : '';
  const paint = fill === 'gradient' ? 'url(#g)' : fill;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${background ?? ''}<g transform="translate(${tx} ${ty}) scale(${scale})">${gradient}<path fill="${paint}" fill-rule="evenodd" d="${d}"/></g></svg>`;
}

/** The icon background (raised night-sky gradient with a soft brand glow), as in icons/app-icon-square.svg. */
function iconBackground(size) {
  const k = size / 1024;
  return `<defs><linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${size}" y2="${size}"><stop offset="0" stop-color="${BG_RAISED}"/><stop offset="1" stop-color="${BG}"/></linearGradient><radialGradient id="glow" cx="${512 * k}" cy="${470 * k}" r="${460 * k}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${BRAND[0]}" stop-opacity="0.32"/><stop offset="0.55" stop-color="${BRAND[1]}" stop-opacity="0.12"/><stop offset="1" stop-color="${BRAND[1]}" stop-opacity="0"/></radialGradient></defs><rect width="${size}" height="${size}" fill="url(#bg)"/><rect width="${size}" height="${size}" fill="url(#glow)"/>`;
}

async function png(svg, file, { flatten = false, width } = {}) {
  let image = sharp(Buffer.from(svg), { density: 384 });
  if (width) image = image.resize({ width });
  if (flatten) image = image.flatten({ background: BG }).removeAlpha();
  const buffer = await image.png({ compressionLevel: 9 }).toBuffer();
  await writeFile(path.join(outDir, file), buffer);
  const meta = await sharp(buffer).metadata();
  console.log(`  ${file.padEnd(28)} ${meta.width}×${meta.height}${meta.hasAlpha ? ' (alpha)' : ''}`);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const mark = await markGeometry();
  console.log(`Writing ${path.relative(process.cwd(), outDir)}/`);

  // iOS / App Store icon: full-bleed square, no transparency (the OS rounds the corners).
  await png(await read('icons/app-icon-square.svg'), 'icon.png', { flatten: true, width: 1024 });

  // Android adaptive icon (108 dp canvas, 72 dp visible, 66 dp safe circle): the mark spans ~56 % of the
  // canvas so it stays inside the safe zone under every launcher mask.
  await png(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${iconBackground(1024)}</svg>`,
    'adaptive-background.png',
    { flatten: true, width: 1024 },
  );
  await png(markSvg(mark, { size: 1024, fraction: 0.56, fill: 'gradient' }), 'adaptive-foreground.png', { width: 1024 });
  // Android 13+ themed icon: a single-colour silhouette the launcher tints.
  await png(markSvg(mark, { size: 1024, fraction: 0.56, fill: '#FFFFFF' }), 'adaptive-monochrome.png', { width: 1024 });

  // Splash: the mark alone (Android 12+ shows the splash icon inside a circle, a wide logo would be cropped).
  await png(markSvg(mark, { size: 1024, fraction: 0.62, fill: 'gradient' }), 'splash-icon.png', { width: 1024 });

  // In-app artwork: horizontal logo for dark surfaces and the mark.
  await png(await read('logo/logo-on-dark.svg'), 'logo-on-dark.png', { width: 960 });
  await png(markSvg(mark, { size: 256, fraction: 0.94, fill: 'gradient' }), 'mark.png', { width: 256 });

  // Web build favicon.
  await png(
    markSvg(mark, { size: 192, fraction: 0.7, fill: 'gradient', background: iconBackground(192) }),
    'favicon.png',
    { width: 48 },
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
