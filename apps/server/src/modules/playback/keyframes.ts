import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { buildKeyframeProbeArgs, buildStartTimeProbeArgs } from './ffmpeg-args';
import { runTool, Semaphore, streamToolLines } from './process';

export interface KeyframeSource {
  id: string;
  path: string;
  sizeBytes: number;
  mtimeMs: number;
}

interface CacheFile {
  path: string;
  sizeBytes: number;
  mtimeMs: number;
  keyframes: number[];
}

/**
 * Video keyframe index per media file (seconds on the HLS timeline = pts - format start_time), needed to cut
 * stream-copied HLS segments on keyframes. Computed once with ffprobe (demux only, no decoding) and cached on
 * disk under TRANSCODE_DIR/keyframes/<mediaFileId>.json (invalidated when the file's size/mtime change).
 * At most `maxConcurrent` scans run at once; concurrent requests for the same file share one scan.
 */
export class KeyframeIndexer {
  private inflight = new Map<string, Promise<number[]>>();
  private readonly slots: Semaphore;

  constructor(
    private readonly opts: { ffprobePath: string; cacheDir: string; log: FastifyBaseLogger; maxConcurrent?: number },
  ) {
    this.slots = new Semaphore(opts.maxConcurrent ?? 2);
  }

  private cachePath(id: string): string {
    return path.join(this.opts.cacheDir, `${id}.json`);
  }

  /** Cached index (no scan), or null. */
  async cached(src: KeyframeSource): Promise<number[] | null> {
    try {
      const data = JSON.parse(await readFile(this.cachePath(src.id), 'utf8')) as CacheFile;
      if (data.path === src.path && data.sizeBytes === src.sizeBytes && data.mtimeMs === src.mtimeMs && Array.isArray(data.keyframes)) {
        return data.keyframes;
      }
    } catch {
      /* not cached */
    }
    return null;
  }

  /** The index, scanning the file when not cached. */
  get(src: KeyframeSource): Promise<number[]> {
    const key = `${src.id}:${src.mtimeMs}:${src.sizeBytes}`;
    let p = this.inflight.get(key);
    if (!p) {
      p = this.load(src).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  private async load(src: KeyframeSource): Promise<number[]> {
    const hit = await this.cached(src);
    if (hit) return hit;
    return this.slots.run(async () => {
      const started = Date.now();
      const keyframes = await this.scan(src.path);
      await mkdir(this.opts.cacheDir, { recursive: true });
      const tmp = `${this.cachePath(src.id)}.${process.pid}.${Date.now()}.tmp`;
      const body: CacheFile = { path: src.path, sizeBytes: src.sizeBytes, mtimeMs: src.mtimeMs, keyframes };
      await writeFile(tmp, JSON.stringify(body));
      await rename(tmp, this.cachePath(src.id));
      this.opts.log.debug({ mediaFileId: src.id, keyframes: keyframes.length, ms: Date.now() - started }, 'keyframe index built');
      return keyframes;
    });
  }

  private async scan(file: string): Promise<number[]> {
    const { stdout } = await runTool(this.opts.ffprobePath, buildStartTimeProbeArgs(file), { timeoutMs: 60_000 });
    const start = Number((JSON.parse(stdout) as { format?: { start_time?: string } }).format?.start_time);
    const offset = Number.isFinite(start) ? start : 0;
    const out: number[] = [];
    await streamToolLines(this.opts.ffprobePath, buildKeyframeProbeArgs(file), (line) => {
      // "pts_time,dts_time,flags" — flags contain "K" for keyframes.
      const [pts, dts, flags] = line.split(',');
      if (!flags?.includes('K')) return;
      const t = Number.parseFloat(pts && pts !== 'N/A' ? pts : (dts ?? ''));
      if (Number.isFinite(t)) out.push(Math.round((t - offset) * 1e6) / 1e6);
    });
    return [...new Set(out)].sort((a, b) => a - b);
  }
}
