import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { ImageStore } from '../../../src/modules/metadata/images';

export type ArtFormat = 'jpeg' | 'png';

const exists = async (file: string) => {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

async function atomicWrite(file: string, data: Buffer | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

/** Bounded parallelism for sharp renders (librsvg text layout is CPU heavy). */
class Limiter {
  private active = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/**
 * Writes generated artwork into the metadata module's image cache exactly where downloaded provider artwork
 * goes (`CONFIG_DIR/images/<shard>/<key>.<ext>`), so `GET /api/v1/images/{key}?w=` serves and resizes it like
 * any other image. Keys are content addressed (`demo_<sha1>`), so re-running the seed reuses files, and a
 * rendered copy is kept in `cacheDir` (shared by every stack using the same demo media directory).
 */
export class DemoArtworkStore {
  private readonly limiter = new Limiter(4);
  /** Puts of the same key share one write (identical SVGs, concurrent callers). */
  private readonly pending = new Map<string, Promise<string>>();
  rendered = 0;
  reused = 0;

  constructor(
    private readonly images: Pick<ImageStore, 'originalsDir' | 'findOriginal'>,
    private readonly cacheDir: string | null,
  ) {}

  static keyFor(svg: string, format: ArtFormat): string {
    return `demo_${createHash('sha1').update(`${format}\n${svg}`).digest('hex')}`;
  }

  /** Same sharding as the metadata image store: first two hex characters of the hash. */
  private storePath(key: string, ext: string): string {
    const hash = key.slice(key.indexOf('_') + 1);
    return path.join(this.images.originalsDir, hash.slice(0, 2), `${key}.${ext}`);
  }

  /** Store the SVG rendered as JPEG (opaque art) or PNG (transparent logos); returns the image key. */
  put(svg: string, format: ArtFormat): Promise<string> {
    const key = DemoArtworkStore.keyFor(svg, format);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const task = this.write(key, svg, format).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }

  private async write(key: string, svg: string, format: ArtFormat): Promise<string> {
    const ext = format === 'jpeg' ? 'jpg' : 'png';
    const target = this.storePath(key, ext);
    if (await exists(target)) {
      this.reused++;
      return key;
    }
    await this.limiter.run(async () => {
      const cached = this.cacheDir ? path.join(this.cacheDir, `${key}.${ext}`) : null;
      if (cached && (await exists(cached))) {
        await mkdir(path.dirname(target), { recursive: true });
        const tmp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
        await copyFile(cached, tmp);
        await rename(tmp, target);
        this.reused++;
        return;
      }
      const pipeline = sharp(Buffer.from(svg));
      // PNG art is transparent (logos): trim the empty margin so clients can size the logo by its bounds.
      const data = await (format === 'jpeg'
        ? pipeline.flatten({ background: '#07090F' }).jpeg({ quality: 86, mozjpeg: true })
        : sharp(await pipeline.png().toBuffer()).trim().png()
      ).toBuffer();
      await atomicWrite(target, data);
      if (cached) await atomicWrite(cached, data).catch(() => undefined);
      this.rendered++;
    });
    if (!(await this.images.findOriginal(key, { fresh: true }))) {
      throw new Error(`Artwork ${key} was written but the image store cannot find it (layout changed?)`);
    }
    return key;
  }
}
