import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChokidarOptions } from 'chokidar';
import { LibraryWatchers, type WatcherLike } from './watchers';

const noop = () => {};
const log = { warn: noop, info: noop, error: noop, debug: noop, trace: noop, fatal: noop } as unknown as FastifyBaseLogger;

class FakeWatcher extends EventEmitter implements WatcherLike {
  closed = false;
  constructor(
    readonly paths: string[],
    readonly options: ChokidarOptions,
  ) {
    super();
  }
  async close() {
    this.closed = true;
  }
}

function setup(opts: { debounceMs?: number; maxWaitMs?: number } = {}) {
  const created: FakeWatcher[] = [];
  const changes: string[] = [];
  const watchers = new LibraryWatchers({
    log,
    debounceMs: opts.debounceMs ?? 30_000,
    maxWaitMs: opts.maxWaitMs,
    onChange: (id) => changes.push(id),
    factory: (paths, options) => {
      const w = new FakeWatcher(paths, options);
      created.push(w);
      return w;
    },
  });
  return { watchers, created, changes };
}

describe('LibraryWatchers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces relevant events per library into one scan request', async () => {
    vi.useFakeTimers();
    const { watchers, created, changes } = setup();
    await watchers.sync([
      { id: 'movies', paths: ['/media/movies'] },
      { id: 'shows', paths: ['/media/shows'] },
    ]);
    expect(created.map((w) => w.paths)).toEqual([['/media/movies'], ['/media/shows']]);
    expect(created[0]!.options).toMatchObject({ ignoreInitial: true, followSymlinks: false, awaitWriteFinish: { stabilityThreshold: 10_000 } });

    const [movies, shows] = created;
    movies!.emit('all', 'add', '/media/movies/A (2001)/A (2001).mkv');
    vi.advanceTimersByTime(20_000);
    movies!.emit('all', 'unlink', '/media/movies/B (2002)/B (2002).mkv');
    movies!.emit('all', 'add', '/media/movies/A (2001)/A (2001).en.srt');
    movies!.emit('all', 'add', '/media/movies/A (2001)/poster.jpg'); // irrelevant
    shows!.emit('all', 'change', '/media/shows/notes.txt'); // irrelevant
    vi.advanceTimersByTime(29_000);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(changes).toEqual(['movies']);
    shows!.emit('all', 'addDir', '/media/shows/New Show');
    vi.advanceTimersByTime(30_000);
    expect(changes).toEqual(['movies', 'shows']);
    await watchers.close();
  });

  it('fires at most maxWait after the first event while changes keep coming', async () => {
    vi.useFakeTimers();
    const { watchers, created, changes } = setup({ debounceMs: 30_000, maxWaitMs: 60_000 });
    await watchers.sync([{ id: 'lib', paths: ['/m'] }]);
    for (let i = 0; i < 10; i++) {
      created[0]!.emit('all', 'change', `/m/file${i}.mkv`);
      vi.advanceTimersByTime(10_000);
    }
    expect(changes).toEqual(['lib']); // fired at 60s despite events every 10s
    await watchers.close();
  });

  it('restarts watchers whose paths changed, stops removed ones and ignores system folders', async () => {
    const { watchers, created } = setup();
    await watchers.sync([{ id: 'a', paths: ['/m/a'] }, { id: 'b', paths: ['/m/b'] }]);
    await watchers.sync([{ id: 'a', paths: ['/m/a'] }, { id: 'b', paths: ['/m/b', '/m/b2'] }]);
    expect(created).toHaveLength(3);
    expect(created[1]!.closed).toBe(true);
    await watchers.sync([{ id: 'b', paths: ['/m/b2', '/m/b'] }]); // same set, other order → kept
    expect(created[0]!.closed).toBe(true);
    expect(created[2]!.closed).toBe(false);
    expect(watchers.watched).toEqual(['b']);

    const ignored = created[2]!.options.ignored as (p: string) => boolean;
    expect(ignored('/m/b')).toBe(false); // watched root itself
    expect(ignored('/m/b/@eaDir')).toBe(true);
    expect(ignored('/m/b/.hidden')).toBe(true);
    expect(ignored('/m/b/Movie (2001)/Sample')).toBe(true);
    expect(ignored('/m/b/Movie (2001)/movie-sample.mkv')).toBe(true);
    expect(ignored('/m/b/Movie (2001)')).toBe(false);
    await watchers.close();
    expect(created[2]!.closed).toBe(true);
  });

  it('never starts a watcher after close(), even when close() lands in the middle of a sync()', async () => {
    const { watchers, created } = setup();
    await watchers.sync([{ id: 'a', paths: ['/m/a'] }]);
    // sync() first awaits closing the old watcher (paths changed), then would start the new one.
    const syncing = watchers.sync([{ id: 'a', paths: ['/m/a2'] }]);
    const closing = watchers.close();
    await Promise.all([syncing, closing]);
    expect(created).toHaveLength(1);
    expect(created[0]!.closed).toBe(true);
    expect(watchers.watched).toEqual([]);
    await watchers.sync([{ id: 'b', paths: ['/m/b'] }]);
    expect(created).toHaveLength(1);
  });

  it('works with real chokidar (new file → scan request)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vc-watch-'));
    const changes: string[] = [];
    const watchers = new LibraryWatchers({ log, debounceMs: 50, stabilityMs: 100, onChange: (id) => changes.push(id) });
    await watchers.sync([{ id: 'real', paths: [dir] }]);
    await new Promise((r) => setTimeout(r, 300)); // let chokidar finish its initial walk
    await mkdir(path.join(dir, 'Movie (2001)'));
    await writeFile(path.join(dir, 'Movie (2001)', 'Movie (2001).mkv'), 'data');
    await vi.waitFor(() => expect(changes).toContain('real'), { timeout: 8_000, interval: 100 });
    await watchers.close();
  });
});
