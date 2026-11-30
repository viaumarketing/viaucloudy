#!/usr/bin/env node
/**
 * Samsung Smart TV (Tizen) package:
 *
 *   pnpm --filter @viaucloudy/tv-web package:tizen [-- --no-build]
 *
 * 1. `vite build` (pass VITE_SERVER_URL to bake a server in);
 * 2. stages dist-tizen/widget/: the build, tizen/config.xml (with package.json's version), the icon, and the Tizen
 *    web API loader (`$WEBAPIS/webapis/webapis.js`: product info for the device name and the 4K check);
 * 3. zips it into dist-tizen/ViauCloudy-<version>-unsigned.wgt.
 *
 * TVs only install signed packages: sign with a Samsung certificate profile in Tizen Studio / the Tizen CLI (see the
 * printed command and docs/APPS.md).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { zipSync } from 'fflate';
import { appDir, build, fail, pkg, stage, storeVersion, writeText } from './package-common.mjs';

const args = process.argv.slice(2);
const outDir = resolve(appDir, 'dist-tizen');
const widget = resolve(outDir, 'widget');
const version = storeVersion(pkg.version);

build(args);
stage(widget);

// config.xml with the release version.
const config = readFileSync(resolve(appDir, 'tizen/config.xml'), 'utf8');
if (!/<widget[^>]*\sversion="[^"]*"/.test(config)) fail('tizen/config.xml has no version attribute.');
writeText(resolve(widget, 'config.xml'), config.replace(/(<widget[^>]*\sversion=")[^"]*(")/, `$1${version}$2`));
writeFileSync(resolve(widget, 'icon.png'), readFileSync(resolve(appDir, 'tizen/icon.png')));

// The Tizen web APIs (webapis.productinfo …) are loaded from the TV's firmware, before the app bundle.
const indexPath = resolve(widget, 'index.html');
const html = readFileSync(indexPath, 'utf8');
if (!html.includes('<!--tizen-webapis-->')) fail('index.html lost its <!--tizen-webapis--> placeholder.');
writeFileSync(indexPath, html.replace('<!--tizen-webapis-->', '<script src="$WEBAPIS/webapis/webapis.js"></script>'));

// Unsigned .wgt (a zip of the widget folder).
const files = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files[relative(widget, path).split('\\').join('/')] = readFileSync(path);
  }
};
walk(widget);
const wgt = resolve(outDir, `ViauCloudy-${version}-unsigned.wgt`);
writeFileSync(wgt, zipSync(files, { level: 9 }));

const rel = (p) => relative(process.cwd(), p) || '.';
console.log(`
✔ Tizen widget staged in ${rel(widget)}
✔ Unsigned package: ${rel(wgt)} (${Object.keys(files).length} files)

Sign it (TVs install signed packages only) with a certificate profile made in Tizen Studio's Certificate Manager
(a Samsung author certificate + the Samsung distributor certificate with your TV's DUID for developer installs):

  tizen package -t wgt -s <profile> -- ${rel(widget)}
  # → ${rel(widget)}/ViauCloudy.wgt, signed. (An existing .wgt can be re-signed the same way: -- ${rel(wgt)})

Install on a TV in Developer Mode:

  sdb connect <tv-ip>            # the TV's address; the IP of this computer must be set in the TV's Developer Mode
  tizen install -n ViauCloudy.wgt -t <device-name> -- ${rel(widget)}
  tizen run -p VCloudyTV1.ViauCloudy -t <device-name>

See docs/APPS.md (Samsung Tizen) for developer mode and Samsung Seller Office.`);
