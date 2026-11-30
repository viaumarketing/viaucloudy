/** Shared helpers of the Tizen / webOS packaging scripts (build, staging, version). */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const distDir = resolve(appDir, 'dist');
const require = createRequire(import.meta.url);

export const pkg = JSON.parse(readFileSync(resolve(appDir, 'package.json'), 'utf8'));

/** `--no-build` reuses dist/ as it is; otherwise `vite build` runs first (VITE_SERVER_URL etc. pass through). */
export function build(args) {
  if (args.includes('--no-build')) {
    if (!existsSync(resolve(distDir, 'index.html'))) fail('dist/ is empty: run without --no-build first.');
    return;
  }
  const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  console.log('› vite build');
  const result = spawnSync(process.execPath, [vite, 'build'], { cwd: appDir, stdio: 'inherit', env: process.env });
  if (result.status !== 0) fail('vite build failed.');
}

/** Copies dist/ into a fresh staging folder. */
export function stage(folder) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(distDir, folder, { recursive: true });
}

export function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** TV stores want x.y.z versions. */
export function storeVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) fail(`package.json version "${version}" is not x.y.z`);
  return `${match[1]}.${match[2]}.${match[3]}`;
}

/** A package's bin script (resolved through its package.json: `exports` often hides bin/). */
export function binOf(packageName, script) {
  try {
    return resolve(dirname(require.resolve(`${packageName}/package.json`)), script);
  } catch {
    return null;
  }
}

export function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}
