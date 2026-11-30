#!/usr/bin/env node
/**
 * Renders the TV launcher artwork of the default ViauCloudy brand from the shared SVG sources in
 * packages/design-tokens/assets (logo/mark.svg, logo/logo-on-dark.svg, icons/app-icon-square.svg):
 *
 *   Android TV   banner 320×180 (leanback launcher row), launcher icon 512×512
 *   Apple TV     layered app icon (back + front) at 1280×768, 400×240 and 800×480,
 *                Top Shelf 1920×720 / 3840×1440 and wide 2320×720 / 4640×1440
 *   Fire TV      Amazon Appstore icon 1280×720 and background 1920×1080 (uploaded in the developer console)
 *   All          app icon 1024×1024, splash mark, in-app logo (1200 px wide) and mark (256 px)
 *
 * Output: apps/tv/brands/viaucloudy/assets/. A white-label brand ships its own PNGs in
 * apps/tv/brands/<brand>/assets/ at the same sizes (see docs/APPS.md, "TV app").
 *
 *   pnpm --filter @viaucloudy/tv brand:assets
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const tokensDir = path.resolve(here, '../../../packages/design-tokens/assets');
const outDir = path.resolve(here, '../brands/viaucloudy/assets');

const BG = '#07090F';
const BG_RAISED = '#121A2E';
const BRAND = ['#4C8DFF', '#9B6BFF'];

const read = (rel) => readFile(path.join(tokensDir, rel), 'utf8');

/** The inner markup + viewBox of an SVG file, to nest it at any position and size. */
function parseSvg(svg) {
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
  if (!viewBox) throw new Error('SVG without viewBox');
  const inner = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<title>[\s\S]*?<\/title>/, '');
  const [, , w, h] = viewBox.split(/\s+/).map(Number);
  return { viewBox, inner, aspect: w / h };
}

/** Nested <svg> placing `art` centred at (cx, cy), `width` wide. Ids are prefixed so copies never collide. */
function place(art, { cx, cy, width, prefix }) {
  const height = width / art.aspect;
  const inner = art.inner.replace(/id="([^"]+)"/g, `id="${prefix}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${prefix}-$1)`);
  return `<svg x="${cx - width / 2}" y="${cy - height / 2}" width="${width}" height="${height}" viewBox="${art.viewBox}">${inner}</svg>`;
}

/**
 * Night sky: a raised gradient, a soft brand glow behind the logo and a faint cloud bank along the bottom —
 * the same language as the in-app backgrounds.
 */
function sky(width, height, { glowX = 0.5, glowY = 0.46, clouds = true } = {}) {
  const r = Math.max(width, height) * 0.55;
  const bank = clouds
    ? `<g fill="#FFFFFF" fill-opacity="0.035">
        <ellipse cx="${width * 0.12}" cy="${height * 1.02}" rx="${width * 0.22}" ry="${height * 0.2}"/>
        <ellipse cx="${width * 0.38}" cy="${height * 1.06}" rx="${width * 0.26}" ry="${height * 0.22}"/>
        <ellipse cx="${width * 0.68}" cy="${height * 1.03}" rx="${width * 0.24}" ry="${height * 0.2}"/>
        <ellipse cx="${width * 0.92}" cy="${height * 1.05}" rx="${width * 0.2}" ry="${height * 0.22}"/>
      </g>`
    : '';
  return `<defs>
      <linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${width}" y2="${height}">
        <stop offset="0" stop-color="${BG_RAISED}"/><stop offset="1" stop-color="${BG}"/>
      </linearGradient>
      <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="${width * glowX}" cy="${height * glowY}" r="${r}">
        <stop offset="0" stop-color="${BRAND[0]}" stop-opacity="0.30"/>
        <stop offset="0.5" stop-color="${BRAND[1]}" stop-opacity="0.12"/>
        <stop offset="1" stop-color="${BRAND[1]}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sky)"/>
    <rect width="${width}" height="${height}" fill="url(#glow)"/>${bank}`;
}

const doc = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

/** Renders at twice the size and scales down to exactly `width`×`height` (smooth edges at every size). */
async function png(svg, file, { opaque = false, width, height } = {}) {
  const size = /<svg[^>]*\swidth="(\d+)"[^>]*\sheight="(\d+)"/.exec(svg);
  const w = width ?? Number(size?.[1]);
  const h = height ?? Number(size?.[2]);
  let image = sharp(Buffer.from(svg), { density: 144 }).resize(w, h, { fit: 'fill' });
  if (opaque) image = image.flatten({ background: BG }).removeAlpha();
  const buffer = await image.png({ compressionLevel: 9 }).toBuffer();
  await writeFile(path.join(outDir, file), buffer);
  const meta = await sharp(buffer).metadata();
  console.log(`  ${file.padEnd(34)} ${meta.width}×${meta.height}${meta.hasAlpha ? ' (alpha)' : ''}`);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const logo = parseSvg(await read('logo/logo-on-dark.svg'));
  const mark = parseSvg(await read('logo/mark.svg'));
  console.log(`Writing ${path.relative(process.cwd(), outDir)}/`);

  // Android TV banner (xhdpi 320×180): the launcher shows it in the apps row; it must carry the app name.
  await png(doc(320, 180, sky(320, 180) + place(logo, { cx: 160, cy: 90, width: 236, prefix: 'b' })), 'tv-banner.png', {
    opaque: true,
  });

  // Android TV launcher icon (square, the system adds the rounding).
  await png(await read('icons/app-icon-square.svg'), 'tv-icon.png', { opaque: true, width: 512, height: 512 });

  // Apple TV layered app icon: opaque back layer (sky) + transparent front layer (the logo), so tvOS can shift
  // them apart for the focus parallax. Front art stays inside the centre ~80 % (the system crops the edges).
  for (const [w, h] of [
    [1280, 768],
    [400, 240],
    [800, 480],
  ]) {
    await png(doc(w, h, sky(w, h, { clouds: true })), `tvos-icon-back-${w}x${h}.png`, { opaque: true });
    await png(doc(w, h, place(logo, { cx: w / 2, cy: h / 2, width: w * 0.66, prefix: 'f' })), `tvos-icon-front-${w}x${h}.png`);
  }

  // Top Shelf (shown above the dock when the app is in the top row): brand art, logo left of centre.
  for (const [w, h] of [
    [1920, 720],
    [3840, 1440],
    [2320, 720],
    [4640, 1440],
  ]) {
    const name = w / h > 2.9 ? `tvos-topshelf-wide-${w}x${h}.png` : `tvos-topshelf-${w}x${h}.png`;
    const logoWidth = h * 1.05;
    await png(
      doc(w, h, sky(w, h, { glowX: 0.5, glowY: 0.5 }) + place(logo, { cx: w / 2, cy: h / 2, width: logoWidth, prefix: 't' })),
      name,
      { opaque: true },
    );
  }

  // Fire TV: the launcher artwork comes from the Amazon Appstore listing, not the APK.
  await png(doc(1280, 720, sky(1280, 720) + place(logo, { cx: 640, cy: 360, width: 860, prefix: 'a' })), 'firetv-icon-1280x720.png', {
    opaque: true,
  });
  await png(doc(1920, 1080, sky(1920, 1080, { glowY: 0.4 })), 'firetv-background-1920x1080.png', { opaque: true });

  // Store / fallback app icon (full-bleed square; Expo needs one even though TV launchers use the art above).
  await png(await read('icons/app-icon-square.svg'), 'icon.png', { opaque: true, width: 1024, height: 1024 });

  // In-app artwork: the horizontal logo (sign-in, navigation rail, About) and the square mark.
  const logoSvg = await read('logo/logo-on-dark.svg');
  await png(logoSvg, 'logo-on-dark.png', { width: 1200, height: Math.round(1200 / logo.aspect) });
  await png(await read('logo/mark.svg'), 'mark.png', { width: 256, height: 256 });

  // Splash: the mark on the night sky (expo-splash-screen centres `image` on `backgroundColor`).
  await png(doc(1024, 1024, place(mark, { cx: 512, cy: 512, width: 1024, prefix: 's' })), 'splash-mark.png');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
