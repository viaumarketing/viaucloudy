#!/usr/bin/env node
/**
 * LG webOS TV package:
 *
 *   pnpm --filter @viaucloudy/tv-web package:webos [-- --no-build]
 *
 * 1. `vite build` (pass VITE_SERVER_URL to bake a server in);
 * 2. stages dist-webos/app/: the build, webos/appinfo.json (with package.json's version) and the icons / splash;
 * 3. packs it with `ares-package` (@webos-tools/cli, a dev dependency) into dist-webos/<id>_<version>_all.ipk.
 *    Without the CLI the staged folder is ready for `ares-package` from the webOS TV SDK.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { appDir, binOf, build, pkg, stage, storeVersion, writeText } from './package-common.mjs';

const args = process.argv.slice(2);
const outDir = resolve(appDir, 'dist-webos');
const app = resolve(outDir, 'app');
const version = storeVersion(pkg.version);

build(args);
stage(app);

const appinfo = JSON.parse(readFileSync(resolve(appDir, 'webos/appinfo.json'), 'utf8'));
appinfo.version = version;
writeText(resolve(app, 'appinfo.json'), `${JSON.stringify(appinfo, null, 2)}\n`);
for (const file of [appinfo.icon, appinfo.largeIcon, appinfo.splashBackground]) {
  writeFileSync(resolve(app, file), readFileSync(resolve(appDir, 'webos', file)));
}

const rel = (p) => relative(process.cwd(), p) || '.';
const found = binOf('@webos-tools/cli', 'bin/ares-package.js');
const aresPackage = found && existsSync(found) ? found : null;

const ipk = resolve(outDir, `${appinfo.id}_${version}_all.ipk`);
if (aresPackage) {
  console.log('› ares-package');
  const result = spawnSync(process.execPath, [aresPackage, rel(app), '-o', rel(outDir)], { stdio: 'inherit' });
  if (result.status !== 0 || !existsSync(ipk)) {
    console.error(`\n✖ ares-package failed. The staged app is in ${rel(app)}; package it with the webOS TV SDK's ares-package.`);
    process.exit(1);
  }
  console.log(`\n✔ webOS package: ${rel(ipk)}`);
} else {
  console.log(`\n! @webos-tools/cli is not installed: package ${rel(app)} with "ares-package ${rel(app)} -o ${rel(outDir)}".`);
}

console.log(`
Install on an LG TV in Developer Mode (the "Developer Mode" app, signed in with your LG developer account):

  ares-setup-device -a tv -i "host=<tv-ip>" -i "port=9922" -i "username=prisoner"
  ares-novacom --device tv --getkey          # passphrase shown in the Developer Mode app
  ares-install --device tv ${rel(ipk)}
  ares-launch --device tv ${appinfo.id}

See docs/APPS.md (LG webOS) for developer mode and the LG Seller Lounge.`);
