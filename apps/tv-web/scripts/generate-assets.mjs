#!/usr/bin/env node
/**
 * Renders the TV app's launcher art from the shared brand sources in packages/design-tokens/assets:
 *
 *   tizen/icon.png          512 × 423  Samsung Smart TV app icon (config.xml <icon>, also the Seller Office icon)
 *   webos/icon.png           80 × 80   LG webOS launcher icon (appinfo.json "icon")
 *   webos/largeIcon.png     130 × 130  LG webOS large icon ("largeIcon")
 *   webos/splash.png       1920 × 1080 webOS splash screen ("splashBackground")
 *   public/icon-192.png     192 × 192  favicon of the browser preview
 *
 *   pnpm --filter @viaucloudy/tv-web exec node scripts/generate-assets.mjs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const brand = resolve(app, '../../packages/design-tokens/assets');
const BG = '#07090F';

const read = (path) => readFile(resolve(brand, path));

async function svgOnCanvas({ svg, width, height, contentWidth, background = BG, glow = true }) {
  const art = await sharp(svg, { density: 600 }).resize({ width: contentWidth }).png().toBuffer();
  const meta = await sharp(art).metadata();
  const glowSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><radialGradient id="g" cx="50%" cy="46%" r="60%">
        <stop offset="0" stop-color="#4C8DFF" stop-opacity="0.30"/>
        <stop offset="0.55" stop-color="#9B6BFF" stop-opacity="0.10"/>
        <stop offset="1" stop-color="#9B6BFF" stop-opacity="0"/>
      </radialGradient></defs>
      <rect width="100%" height="100%" fill="${background}"/>
      ${glow ? '<rect width="100%" height="100%" fill="url(#g)"/>' : ''}
    </svg>`,
  );
  return sharp(glowSvg)
    .composite([{ input: art, left: Math.round((width - meta.width) / 2), top: Math.round((height - meta.height) / 2) }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function out(path, buffer) {
  const file = resolve(app, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, buffer);
  console.log(`wrote ${path}`);
}

const stacked = await read('logo/logo-stacked-on-dark.svg');
const square = await read('icons/app-icon-square.svg');

await out('tizen/icon.png', await svgOnCanvas({ svg: stacked, width: 512, height: 423, contentWidth: 340 }));
await out('webos/icon.png', await sharp(square, { density: 300 }).resize(80, 80).png({ compressionLevel: 9 }).toBuffer());
await out('webos/largeIcon.png', await sharp(square, { density: 300 }).resize(130, 130).png({ compressionLevel: 9 }).toBuffer());
await out('webos/splash.png', await svgOnCanvas({ svg: stacked, width: 1920, height: 1080, contentWidth: 640 }));
await out('public/icon-192.png', await read('icons/icon-192.png'));
