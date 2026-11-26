import { opendir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isIgnoredDirName, isIgnoredFileName, isSubtitleFile, isVideoFile } from './parser';
import { isInside, type RootPair, realInsideRoots } from './paths';

export interface FoundVideo {
  path: string;
  dir: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface WalkResult {
  videos: FoundVideo[];
  /** Directory → subtitle file names directly inside it. */
  subtitlesByDir: Map<string, string[]>;
  /** Directory → video file names directly inside it. */
  videosByDir: Map<string, string[]>;
  errors: Array<{ path: string; message: string }>;
  /** Directories visited (a mounted-but-empty share shows up as 1 dir, 0 entries). */
  dirCount: number;
  /** Entries seen in the root directory itself (0 = empty / unmounted share). */
  rootEntryCount: number;
}

export interface WalkOptions {
  /** MEDIA_ROOTS (with realpaths): symlinks resolving outside them are skipped. */
  roots: RootPair[];
  onDirectory?: (dir: string) => void;
  /** Checked between directories; return true to abort the walk. */
  shouldAbort?: () => boolean;
}

const errMessage = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? (e as Error)?.message ?? String(e);

/**
 * Recursively lists video + subtitle files below `root` (fs.promises.opendir, iterative, no recursion limit
 * problems). Hidden entries, NAS system folders and extras/sample folders are skipped. Symlinks are followed
 * only when their target stays inside MEDIA_ROOTS; directory cycles are broken by realpath.
 */
export async function walkLibraryPath(root: string, opts: WalkOptions): Promise<WalkResult> {
  const result: WalkResult = {
    videos: [],
    subtitlesByDir: new Map(),
    videosByDir: new Map(),
    errors: [],
    dirCount: 0,
    rootEntryCount: 0,
  };
  const visited = new Set<string>();
  try {
    visited.add(await realpath(root));
  } catch (e) {
    result.errors.push({ path: root, message: errMessage(e) });
    return result;
  }

  const stack: string[] = [root];
  while (stack.length) {
    if (opts.shouldAbort?.()) break;
    const dir = stack.pop()!;
    opts.onDirectory?.(dir);
    result.dirCount++;
    let handle;
    try {
      handle = await opendir(dir);
    } catch (e) {
      result.errors.push({ path: dir, message: errMessage(e) });
      continue;
    }
    const subdirs: string[] = [];
    const videoNames: string[] = [];
    try {
      for await (const entry of handle) {
        if (dir === root) result.rootEntryCount++;
        const full = path.join(dir, entry.name);
        let isDir = entry.isDirectory();
        let isFile = entry.isFile();
        if (entry.isSymbolicLink()) {
          // Follow only links that stay inside MEDIA_ROOTS.
          try {
            const target = await realpath(full);
            if (!realInsideRoots(target, opts.roots)) continue;
            const st = await stat(target);
            isDir = st.isDirectory();
            isFile = st.isFile();
            if (isDir) {
              if (visited.has(target)) continue; // cycle or already walked through another link
              visited.add(target);
            }
          } catch {
            continue; // dangling link
          }
        } else if (isDir) {
          // Real directories can still be reached twice through linked parents; dedupe by realpath.
          try {
            const target = await realpath(full);
            if (visited.has(target)) continue;
            visited.add(target);
          } catch {
            continue;
          }
        }
        if (isDir) {
          if (!isIgnoredDirName(entry.name)) subdirs.push(full);
          continue;
        }
        if (!isFile || isIgnoredFileName(entry.name)) continue;
        if (isVideoFile(entry.name)) videoNames.push(entry.name);
        else if (isSubtitleFile(entry.name)) push(result.subtitlesByDir, dir, entry.name);
      }
    } catch (e) {
      result.errors.push({ path: dir, message: errMessage(e) });
    }
    // Size + mtime of the folder's videos, stat'ed in parallel (on a cold NAS disk every stat is a seek).
    const stats = await Promise.allSettled(videoNames.map((name) => stat(path.join(dir, name))));
    stats.forEach((s, i) => {
      const name = videoNames[i]!;
      const full = path.join(dir, name);
      if (s.status === 'rejected') {
        result.errors.push({ path: full, message: errMessage(s.reason) });
        return;
      }
      if (s.value.size === 0) return; // placeholder / still being created
      result.videos.push({ path: full, dir, name, sizeBytes: s.value.size, mtimeMs: Math.floor(s.value.mtimeMs) });
      push(result.videosByDir, dir, name);
    });
    // Depth-first in name order (stack → reverse) keeps progress output stable.
    subdirs.sort((a, b) => b.localeCompare(a));
    stack.push(...subdirs);
  }
  return result;
}

function push(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The library path (longest match) that contains `file`, or null. */
export function libraryRootFor(file: string, libraryPaths: string[]): string | null {
  let best: string | null = null;
  for (const p of libraryPaths) {
    if (isInside(file, p) && (!best || p.length > best.length)) best = p;
  }
  return best;
}
