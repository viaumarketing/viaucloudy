import path from 'node:path';
import { watch as chokidarWatch, type ChokidarOptions } from 'chokidar';
import type { FastifyBaseLogger } from 'fastify';
import { isIgnoredDirName, isIgnoredFileName, isSubtitleFile, isVideoFile } from './parser';

/** The parts of a chokidar FSWatcher we use (lets tests inject a fake). */
export interface WatcherLike {
  on(event: 'all', listener: (eventName: string, path: string) => void): unknown;
  on(event: 'error', listener: (err: unknown) => void): unknown;
  close(): Promise<void>;
}

export type WatchFactory = (paths: string[], options: ChokidarOptions) => WatcherLike;

export interface WatchTarget {
  id: string;
  paths: string[];
}

export interface LibraryWatchersOptions {
  /** Called (debounced) when something relevant changed below a library's paths. */
  onChange: (libraryId: string) => void;
  log: FastifyBaseLogger;
  /** Quiet period before a scan is requested. Default 30 s. */
  debounceMs?: number;
  /** Upper bound while changes keep coming (long copies). Default 10 min. */
  maxWaitMs?: number;
  /** awaitWriteFinish stability threshold. Default 10 s. */
  stabilityMs?: number;
  factory?: WatchFactory;
}

/** Ignore hidden entries, NAS system folders and extras folders (the scanner skips them anyway). */
function ignored(p: string): boolean {
  const name = path.basename(p);
  return name.startsWith('.') || isIgnoredDirName(name) || isIgnoredFileName(name);
}

function relevant(eventName: string, p: string): boolean {
  if (eventName === 'addDir' || eventName === 'unlinkDir') return true;
  if (eventName === 'add' || eventName === 'change' || eventName === 'unlink') {
    const name = path.basename(p);
    return isVideoFile(name) || isSubtitleFile(name);
  }
  return false;
}

/**
 * Filesystem watchers (chokidar) for libraries with `watchForChanges`. Events are debounced per library
 * (default 30 s of quiet, at most 10 min while a long copy keeps producing events) and turned into one scan
 * request. Network shares (SMB/NFS) often deliver no inotify events — the periodic scan covers those.
 */
export class LibraryWatchers {
  private readonly watchers = new Map<string, { signature: string; watcher: WatcherLike }>();
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; firstAt: number }>();
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly factory: WatchFactory;
  private closed = false;

  constructor(private readonly opts: LibraryWatchersOptions) {
    this.debounceMs = opts.debounceMs ?? 30_000;
    this.maxWaitMs = opts.maxWaitMs ?? 10 * 60_000;
    this.factory = opts.factory ?? ((paths, options) => chokidarWatch(paths, options));
  }

  /** Library ids currently watched. */
  get watched(): string[] {
    return [...this.watchers.keys()];
  }

  /** Watch exactly `targets` (starts new watchers, restarts changed ones, stops removed ones). */
  async sync(targets: WatchTarget[]): Promise<void> {
    if (this.closed) return;
    const wanted = new Map(targets.map((t) => [t.id, t]));
    for (const [id, w] of [...this.watchers]) {
      const t = wanted.get(id);
      if (!t || [...t.paths].sort().join('\0') !== w.signature) await this.unwatch(id);
    }
    for (const t of targets) if (!this.watchers.has(t.id) && t.paths.length) this.start(t);
  }

  private start(target: WatchTarget): void {
    // close() may have run while sync() awaited an unwatch: a watcher started now would never be closed and
    // (persistent) would keep the process alive.
    if (this.closed) return;
    const roots = new Set(target.paths);
    const watcher = this.factory(target.paths, {
      ignoreInitial: true,
      persistent: true,
      followSymlinks: false,
      ignorePermissionErrors: true,
      awaitWriteFinish: { stabilityThreshold: this.opts.stabilityMs ?? 10_000, pollInterval: 1_000 },
      // Never ignore the library roots themselves (e.g. a share named ".media").
      ignored: (p: string) => !roots.has(p) && ignored(p),
    });
    let warned = false;
    watcher.on('all', (eventName, p) => {
      if (relevant(eventName, p)) this.bump(target.id);
    });
    watcher.on('error', (err) => {
      // ENOSPC: inotify watch limit reached (raise fs.inotify.max_user_watches on the NAS or disable watching).
      if (!warned) this.opts.log.warn({ err, libraryId: target.id }, 'library watcher error');
      warned = true;
    });
    this.watchers.set(target.id, { signature: [...target.paths].sort().join('\0'), watcher });
  }

  private bump(libraryId: string): void {
    if (this.closed) return;
    const now = Date.now();
    const existing = this.pending.get(libraryId);
    const firstAt = existing?.firstAt ?? now;
    if (existing) clearTimeout(existing.timer);
    const delay = Math.max(0, Math.min(this.debounceMs, firstAt + this.maxWaitMs - now));
    const timer = setTimeout(() => {
      this.pending.delete(libraryId);
      this.opts.onChange(libraryId);
    }, delay);
    timer.unref?.();
    this.pending.set(libraryId, { timer, firstAt });
  }

  private async unwatch(libraryId: string): Promise<void> {
    const w = this.watchers.get(libraryId);
    this.watchers.delete(libraryId);
    const p = this.pending.get(libraryId);
    if (p) clearTimeout(p.timer);
    this.pending.delete(libraryId);
    if (w) {
      try {
        await w.watcher.close();
      } catch (err) {
        this.opts.log.warn({ err, libraryId }, 'failed to close library watcher');
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.watchers.keys()].map((id) => this.unwatch(id)));
  }
}
