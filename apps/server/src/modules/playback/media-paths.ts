import { realpath } from 'node:fs/promises';
import path from 'node:path';

export type MediaPathResult = { ok: true; path: string } | { ok: false; reason: 'unavailable' | 'outside_media_roots' };

const isInside = (file: string, root: string): boolean =>
  file === root || file.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);

/**
 * Real path of `file` when it lies inside one of `mediaRoots`, resolving symlinks in the file name and every
 * parent directory first. A lexical check alone would let a symlink inside a library (e.g. `movie.mkv →
 * /etc/shadow`, or a linked folder) stream files from anywhere on the NAS. Roots are matched both as configured
 * and by their own real path (a root may itself be a symlink, e.g. /media → /volume1/video). Callers open the
 * returned path, not the stored one, so a link swapped after the check is not followed either.
 */
export async function resolveInMediaRoots(file: string, mediaRoots: readonly string[]): Promise<MediaPathResult> {
  let real: string;
  try {
    real = await realpath(file);
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  const roots = await Promise.all(
    mediaRoots.map(async (root) => {
      const lexical = path.resolve(root);
      const resolved = await realpath(lexical).catch(() => lexical);
      return [lexical, resolved];
    }),
  );
  return roots.flat().some((root) => isInside(real, root)) ? { ok: true, path: real } : { ok: false, reason: 'outside_media_roots' };
}
