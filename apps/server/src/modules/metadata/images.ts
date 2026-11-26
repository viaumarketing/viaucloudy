import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import sharp from 'sharp';
import { IMAGE_KEY_PATTERN, snapToServedImageWidth, type ImageFormat } from '@viaucloudy/contracts';
import { LruCache, mapLimit, Semaphore, type HttpRequester } from './http';
import type { RemoteImage } from './model';

/** Largest artwork file we accept from a provider CDN. */
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const DOWNLOAD_CONCURRENCY = 8;
const MAX_REDIRECTS = 3;
/** Resizes run on a public endpoint: bound them so a burst of cold renditions can't exhaust a small NAS. */
const RENDER_CONCURRENCY = Math.max(1, Math.min(4, availableParallelism()));

/**
 * Artwork is only ever downloaded from the providers' image CDNs over HTTPS. URLs come from provider data
 * (TheTVDB is community-edited), so anything else — another host, an internal address, plain HTTP — is refused
 * instead of letting the server fetch arbitrary URLs from inside the NAS network.
 */
const ARTWORK_HOST_SUFFIXES = ['tmdb.org', 'themoviedb.org', 'thetvdb.com'];

export function isAllowedArtworkUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase();
  return ARTWORK_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Read a body but give up (null) as soon as it exceeds `max` bytes — never buffers more than that. */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

/** Does an If-None-Match header match `etag` (weak comparison, list and `*` aware)? */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((tag) => {
    const t = tag.trim();
    return t === '*' || t.replace(/^W\//, '') === etag;
  });
}

const ORIGINAL_EXTS = ['jpg', 'png', 'webp'] as const;
type OriginalExt = (typeof ORIGINAL_EXTS)[number];
const MIME: Record<OriginalExt | 'jpeg', string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export interface ServedImage {
  file: string;
  size: number;
  contentType: string;
  etag: string;
  /** The client's If-None-Match already matches: answer 304 (no rendition was produced). */
  notModified: boolean;
}

export interface ImageStoreOptions {
  /** Secret for image keys (see imageKeyFor / imageKeySecretFrom). Keys stay stable while it does. */
  keySecret: string;
  /** Largest download accepted (bytes). */
  maxDownloadBytes?: number;
}

/**
 * Cache key for remote artwork: provider prefix + HMAC-SHA1 (keyed with a server secret) of its stable id (TMDB
 * path / TVDB URL). Not a plain hash on purpose: GET /images/:key is public, and sha1 of a public provider path
 * would let anyone probe whether a given movie's poster — i.e. the movie — is in this server's library.
 */
export const imageKeyFor = (img: Pick<RemoteImage, 'source' | 'id'>, secret: string): string =>
  `${img.source}_${createHmac('sha1', secret).update(`${img.source}:${img.id}`).digest('hex')}`;

/** Dedicated image-key secret derived from the server secret (the server secret itself is never used directly). */
export const imageKeySecretFrom = (serverSecret: string): string =>
  createHmac('sha256', serverSecret).update('viaucloudy:image-keys:v1').digest('hex');

export const isImageKey = (key: string): boolean => IMAGE_KEY_PATTERN.test(key);

/** First two hex chars of the hash spread files over 256 directories. */
const shardOf = (key: string): string => key.slice(key.indexOf('_') + 1, key.indexOf('_') + 3);

const exists = async (file: string): Promise<number | null> => {
  try {
    const s = await stat(file);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
};

/** Write via a temp file + rename so readers never see a partial image. */
async function atomicWrite(file: string, data: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Local artwork cache.
 *  - Originals: CONFIG_DIR/images/<shard>/<key>.<jpg|png|webp> (downloaded once, de-duplicated by key).
 *  - Renditions: CONFIG_DIR/cache/images/<shard>/<key>_<width|o>.<webp|jpg> (created on first request).
 * Keys are validated against a strict pattern before they ever touch the file system.
 */
export class ImageStore {
  readonly originalsDir: string;
  readonly renditionsDir: string;
  private readonly downloads = new Map<string, Promise<string | null>>();
  private readonly renders = new Map<string, Promise<void>>();
  private readonly renderSlots = new Semaphore(RENDER_CONCURRENCY);
  private readonly maxDownloadBytes: number;
  private readonly keySecret: string;
  /** key → original file (positive lookups only, files are immutable). */
  private readonly located = new LruCache<{ file: string; ext: OriginalExt; size: number }>(5000, 10 * 60_000);

  constructor(
    configDir: string,
    private readonly http: () => HttpRequester,
    private readonly log: FastifyBaseLogger,
    opts: ImageStoreOptions,
  ) {
    if (!opts.keySecret) throw new Error('ImageStore needs a key secret');
    this.originalsDir = path.join(configDir, 'images');
    this.renditionsDir = path.join(configDir, 'cache', 'images');
    this.maxDownloadBytes = opts.maxDownloadBytes ?? MAX_DOWNLOAD_BYTES;
    this.keySecret = opts.keySecret;
  }

  /** The cache key a remote image gets (whether or not it was downloaded yet). */
  keyFor(img: Pick<RemoteImage, 'source' | 'id'>): string {
    return imageKeyFor(img, this.keySecret);
  }

  private originalPath(key: string, ext: OriginalExt): string {
    return path.join(this.originalsDir, shardOf(key), `${key}.${ext}`);
  }

  /**
   * Locate the original file of a key (probing the known extensions). `fresh` bypasses the in-memory
   * location cache (used before downloading, in case files were removed from disk).
   */
  async findOriginal(key: string, opts: { fresh?: boolean } = {}): Promise<{ file: string; ext: OriginalExt; size: number } | null> {
    if (!isImageKey(key)) return null;
    const hit = opts.fresh ? undefined : this.located.get(key);
    if (hit) return hit;
    for (const ext of ORIGINAL_EXTS) {
      const file = this.originalPath(key, ext);
      const size = await exists(file);
      if (size !== null) {
        const found = { file, ext, size };
        this.located.set(key, found);
        return found;
      }
    }
    return null;
  }

  /**
   * Make sure a remote image is in the cache. Returns its key, or null when it cannot be downloaded (404,
   * not an image, too large ...). Never throws — artwork problems must not fail a metadata refresh.
   */
  ensure(img: RemoteImage): Promise<string | null> {
    const key = this.keyFor(img);
    const pending = this.downloads.get(key);
    if (pending) return pending;
    const task = this.download(key, img).finally(() => this.downloads.delete(key));
    this.downloads.set(key, task);
    return task;
  }

  /** Download many (deduplicated); resolves to a map of `source:id` → key for the successful ones. */
  async ensureMany(images: Array<RemoteImage | null | undefined>): Promise<Map<string, string>> {
    const unique = new Map<string, RemoteImage>();
    for (const img of images) if (img) unique.set(remoteImageId(img), img);
    const out = new Map<string, string>();
    await mapLimit([...unique.values()], DOWNLOAD_CONCURRENCY, async (img) => {
      const key = await this.ensure(img);
      if (key) out.set(remoteImageId(img), key);
    });
    return out;
  }

  /** GET an artwork URL, following at most MAX_REDIRECTS redirects — each hop must pass the host allowlist. */
  private async fetchArtwork(url: string): Promise<Response | null> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedArtworkUrl(current)) {
        this.log.warn({ url: current }, 'artwork URL is not on a provider CDN, skipped');
        return null;
      }
      const res = await this.http().send(current, { headers: { accept: 'image/*' }, redirect: 'manual' });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!location) return res;
      await res.body?.cancel().catch(() => undefined);
      current = new URL(location, current).href;
    }
    this.log.warn({ url }, 'artwork redirected too often, skipped');
    return null;
  }

  private async download(key: string, img: RemoteImage): Promise<string | null> {
    if (await this.findOriginal(key, { fresh: true })) return key;
    try {
      const res = await this.fetchArtwork(img.url);
      if (!res) return null;
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        this.log.warn({ url: img.url, status: res.status }, 'artwork download failed');
        return null;
      }
      // Content-Length is only a hint (it may be absent or wrong): readCapped enforces the limit while streaming.
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > this.maxDownloadBytes) await res.body?.cancel().catch(() => undefined);
      const data = declared > this.maxDownloadBytes ? null : await readCapped(res, this.maxDownloadBytes);
      if (!data) {
        this.log.warn({ url: img.url, bytes: declared || undefined }, 'artwork too large, skipped');
        return null;
      }
      if (data.length === 0) return null;
      // Trust the bytes, not the URL / content-type: only real JPEG/PNG/WebP images are stored.
      const meta = await sharp(data).metadata().catch(() => null);
      const ext: OriginalExt | null = meta?.format === 'jpeg' ? 'jpg' : meta?.format === 'png' ? 'png' : meta?.format === 'webp' ? 'webp' : null;
      if (!ext) {
        this.log.warn({ url: img.url, format: meta?.format }, 'artwork is not a supported image, skipped');
        return null;
      }
      const file = this.originalPath(key, ext);
      await atomicWrite(file, data);
      this.located.set(key, { file, ext, size: data.length });
      return key;
    } catch (err) {
      this.log.warn({ err, url: img.url }, 'artwork download error');
      return null;
    }
  }

  /**
   * Resolve a request for `key` to a file on disk. Without width/format → the original. Otherwise a rendition
   * (resized to the snapped width, never upscaled) is created once and reused.
   */
  /**
   * `ifNoneMatch` (the request header) is checked before any rendering: keys and renditions are immutable, so a
   * matching ETag is always still valid and a 304 never pays for a resize.
   */
  async serve(key: string, opts: { width?: number; format?: ImageFormat; ifNoneMatch?: string }): Promise<ServedImage | null> {
    const original = await this.findOriginal(key);
    if (!original) return null;
    if (opts.width === undefined && opts.format === undefined) {
      const etag = `"${key}"`;
      return { file: original.file, size: original.size, contentType: MIME[original.ext], etag, notModified: etagMatches(opts.ifNoneMatch, etag) };
    }
    const width = opts.width === undefined ? null : snapToServedImageWidth(opts.width);
    const format: ImageFormat = opts.format ?? 'webp';
    const ext = format === 'jpeg' ? 'jpg' : 'webp';
    const variant = `${width ?? 'o'}`;
    const file = path.join(this.renditionsDir, shardOf(key), `${key}_${variant}.${ext}`);
    const etag = `"${key}-${variant}-${format}"`;
    if (etagMatches(opts.ifNoneMatch, etag)) return { file, size: 0, contentType: MIME[format], etag, notModified: true };
    let size = await exists(file);
    if (size === null) {
      await this.render(original.file, file, width, format);
      size = (await exists(file)) ?? 0;
    }
    return { file, size, contentType: MIME[format], etag, notModified: false };
  }

  private render(source: string, target: string, width: number | null, format: ImageFormat): Promise<void> {
    const pending = this.renders.get(target);
    if (pending) return pending;
    const task = this.renderSlots
      .run(async () => {
        let pipeline = sharp(source, { failOn: 'none' }).rotate();
        if (width) pipeline = pipeline.resize({ width, withoutEnlargement: true });
        pipeline =
          format === 'jpeg'
            ? pipeline.flatten({ background: '#000000' }).jpeg({ quality: 82, progressive: true, mozjpeg: true })
            : pipeline.webp({ quality: 80, effort: 4 });
        await atomicWrite(target, await pipeline.toBuffer());
      })
      .finally(() => this.renders.delete(target));
    this.renders.set(target, task);
    return task;
  }
}

export const remoteImageId = (img: Pick<RemoteImage, 'source' | 'id'>): string => `${img.source}:${img.id}`;
