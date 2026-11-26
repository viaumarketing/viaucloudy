import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * MEDIA_ROOTS confinement. Every path the library module touches (library paths, folder browser, scanner
 * symlinks) must be inside a configured root — both textually (normalised path) and physically (realpath, so
 * symlinks cannot escape).
 */

/** `child` equals `parent` or lies below it (both absolute + normalised). */
export function isInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child.startsWith(prefix);
}

/** True when any segment of the raw input is "..". */
export function hasTraversal(input: string): boolean {
  return input.split(/[\\/]+/).some((seg) => seg === '..');
}

/** Normalised absolute path without a trailing separator (root "/" stays "/"). */
export function normalizeAbsolute(input: string): string {
  const resolved = path.resolve(input);
  return resolved.length > 1 && resolved.endsWith(path.sep) ? resolved.slice(0, -1) : resolved;
}

export interface RootPair {
  /** Configured root (normalised). */
  root: string;
  /** Its realpath. */
  real: string;
}

/** Configured MEDIA_ROOTS that currently exist, with their realpaths (deduplicated). */
export async function existingRoots(mediaRoots: string[]): Promise<RootPair[]> {
  const out: RootPair[] = [];
  for (const r of mediaRoots) {
    const root = normalizeAbsolute(r);
    try {
      const real = await realpath(root);
      if ((await stat(real)).isDirectory() && !out.some((o) => o.root === root)) out.push({ root, real });
    } catch {
      /* root missing / unmounted — not browseable */
    }
  }
  return out;
}

/** True when `real` (a realpath) is inside one of the roots' realpaths. */
export const realInsideRoots = (real: string, roots: RootPair[]): boolean => roots.some((r) => isInside(real, r.real));

export type PathCheckFailure = 'not_absolute' | 'traversal' | 'outside_roots' | 'not_found' | 'not_directory';

export type PathCheck = { ok: true; path: string; real: string } | { ok: false; reason: PathCheckFailure };

/**
 * Validates a directory path against MEDIA_ROOTS: absolute, no "..", textually under a root, exists, its
 * realpath under a root's realpath (symlink escapes rejected) and a directory. Returns the normalised logical
 * path (what we store / show) and its realpath.
 */
export async function checkDirectoryInRoots(input: string, mediaRoots: string[]): Promise<PathCheck> {
  if (!path.isAbsolute(input)) return { ok: false, reason: 'not_absolute' };
  if (hasTraversal(input)) return { ok: false, reason: 'traversal' };
  const logical = normalizeAbsolute(input);
  const configured = mediaRoots.map(normalizeAbsolute);
  if (!configured.some((root) => isInside(logical, root))) return { ok: false, reason: 'outside_roots' };
  let real: string;
  try {
    real = await realpath(logical);
  } catch {
    return { ok: false, reason: 'not_found' };
  }
  const roots = await existingRoots(mediaRoots);
  if (!realInsideRoots(real, roots)) return { ok: false, reason: 'outside_roots' };
  try {
    if (!(await stat(real)).isDirectory()) return { ok: false, reason: 'not_directory' };
  } catch {
    return { ok: false, reason: 'not_found' };
  }
  return { ok: true, path: logical, real };
}

export const PATH_CHECK_MESSAGES: Record<PathCheckFailure, string> = {
  not_absolute: 'Path must be absolute',
  traversal: 'Path must not contain ".." segments',
  outside_roots: 'Path is outside the configured MEDIA_ROOTS',
  not_found: 'Path does not exist',
  not_directory: 'Path is not a directory',
};
