import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IMAGE_KEY_PATTERN } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { HttpRequester } from './http';
import { imageKeyFor, imageKeySecretFrom, ImageStore } from './images';
import { metadataOf, useFakeProviders } from './test-support';

describe('metadata: GET /images/:key', () => {
  let t: TestContext;
  let posterKey: string;
  let logoKey: string;

  /** Put an original straight into the cache layout (CONFIG_DIR/images/<shard>/<key>.<ext>). */
  const seed = async (id: string, image: ReturnType<typeof sharp>, ext: 'jpg' | 'png') => {
    const key = metadataOf(t).images.keyFor({ source: 'tmdb', id });
    const dir = path.join(metadataOf(t).images.originalsDir, key.slice(5, 7));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${key}.${ext}`), await image.toBuffer());
    return key;
  };

  beforeAll(async () => {
    t = await createTestContext();
    posterKey = await seed('/poster.jpg', sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#203040' } }).jpeg(), 'jpg');
    logoKey = await seed('/logo.png', sharp({ create: { width: 800, height: 310, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png(), 'png');
  });
  afterAll(() => t.close());

  const get = (url: string, headers: Record<string, string> = {}) => t.app.inject({ method: 'GET', url: `/api/v1/images/${url}`, headers });

  it('serves the original when no width/format is requested', async () => {
    const res = await get(posterKey);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers.etag).toBe(`"${posterKey}"`);
    expect(Number(res.headers['content-length'])).toBe(res.rawPayload.length);
    expect(await sharp(res.rawPayload).metadata()).toMatchObject({ width: 1000, height: 1500, format: 'jpeg' });
  });

  it('resizes to the snapped width as WebP and caches the rendition on disk', async () => {
    const res = await get(`${posterKey}?w=300`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers.etag).toBe(`"${posterKey}-342-webp"`);
    expect(await sharp(res.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 342, height: 513 });

    const rendition = path.join(t.config.configDir, 'cache', 'images', posterKey.slice(5, 7), `${posterKey}_342.webp`);
    expect(existsSync(rendition)).toBe(true);
    const { mtimeMs } = await stat(rendition);
    const again = await get(`${posterKey}?w=342&format=webp`);
    expect(again.rawPayload.equals(res.rawPayload)).toBe(true);
    expect((await stat(rendition)).mtimeMs).toBe(mtimeMs); // served from the disk cache
  });

  it('never upscales and snaps tiny widths up', async () => {
    const big = await get(`${posterKey}?w=3000`);
    expect(big.headers.etag).toBe(`"${posterKey}-3840-webp"`);
    expect((await sharp(big.rawPayload).metadata()).width).toBe(1000);
    const tiny = await get(`${posterKey}?w=1`);
    expect((await sharp(tiny.rawPayload).metadata()).width).toBe(92);
  });

  it('encodes JPEG on request (transparent logos are flattened) and keeps alpha in WebP', async () => {
    const jpeg = await get(`${logoKey}?w=185&format=jpeg`);
    expect(jpeg.headers['content-type']).toBe('image/jpeg');
    expect(await sharp(jpeg.rawPayload).metadata()).toMatchObject({ format: 'jpeg', width: 185, hasAlpha: false });
    const webp = await get(`${logoKey}?w=500&format=webp`);
    expect(await sharp(webp.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 500, hasAlpha: true });
    const original = await get(logoKey);
    expect(original.headers['content-type']).toBe('image/png');
    const fullJpeg = await get(`${logoKey}?format=jpeg`);
    expect(await sharp(fullJpeg.rawPayload).metadata()).toMatchObject({ format: 'jpeg', width: 800 });
  });

  it('answers conditional requests with 304', async () => {
    const first = await get(`${posterKey}?w=780`);
    const res = await get(`${posterKey}?w=780`, { 'if-none-match': first.headers.etag as string });
    expect(res.statusCode).toBe(304);
    expect(res.rawPayload.length).toBe(0);
    expect((await get(`${posterKey}?w=780`, { 'if-none-match': '"other"' })).statusCode).toBe(200);
  });

  it('handles concurrent requests for a new rendition', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => get(`${posterKey}?w=1280&format=jpeg`)));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.rawPayload.toString('base64'))).size).toBe(1);
  });

  it('supports HEAD', async () => {
    const res = await t.app.inject({ method: 'HEAD', url: `/api/v1/images/${posterKey}?w=154` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
  });

  it('rejects malformed keys and parameters with 400 and unknown keys with 404', async () => {
    for (const bad of ['..%2F..%2Fsecret.key', 'tmdb_xyz', `TMDB_${'a'.repeat(40)}`, `tmdb_${'A'.repeat(40)}`, `tmdb_${'a'.repeat(40)}.jpg`, `_${'a'.repeat(40)}`]) {
      const res = await get(bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error.code).toBe('validation_failed');
    }
    expect((await get(`${posterKey}?w=0`)).statusCode).toBe(400);
    expect((await get(`${posterKey}?w=abc`)).statusCode).toBe(400);
    expect((await get(`${posterKey}?w=20000`)).statusCode).toBe(400);
    expect((await get(`${posterKey}?format=gif`)).statusCode).toBe(400);
    const missing = await get(`tvdb_${'0'.repeat(40)}?w=342`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');
  });

  it('answers a matching If-None-Match with 304 without rendering the variant', async () => {
    const rendition = path.join(t.config.configDir, 'cache', 'images', posterKey.slice(5, 7), `${posterKey}_154.jpg`);
    const etag = `"${posterKey}-154-jpeg"`;
    const res = await get(`${posterKey}?w=154&format=jpeg`, { 'if-none-match': `W/"other", ${etag}` });
    expect(res.statusCode).toBe(304);
    expect(res.headers.etag).toBe(etag);
    expect(existsSync(rendition)).toBe(false);
    expect((await get(`${posterKey}`, { 'if-none-match': `"${posterKey}"` })).statusCode).toBe(304);
    // Unknown keys stay 404 even with a wildcard.
    expect((await get(`tvdb_${'0'.repeat(40)}?w=154`, { 'if-none-match': '*' })).statusCode).toBe(404);
  });

  it('downloads artwork only from provider CDNs over HTTPS, re-checking every redirect hop', async () => {
    const fake = await useFakeProviders(t, {});
    const store = metadataOf(t).images;
    for (const url of [
      'http://image.tmdb.org/t/p/original/plain-http.jpg',
      'https://192.168.1.1/admin.jpg',
      'https://localhost/x.jpg',
      'https://evil.example/thetvdb.com/x.jpg',
      'https://thetvdb.com.evil.example/x.jpg',
      'https://user:pass@artworks.thetvdb.com/x.jpg',
      'https://artworks.thetvdb.com:8443/x.jpg',
    ]) {
      expect(await store.ensure({ source: 'tvdb', id: url, url }), url).toBeNull();
    }
    expect(fake.calls).toHaveLength(0);

    fake.intercept(/hop-internal\.jpg/, () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.5/secret.jpg' } }));
    fake.intercept(/hop-ok\.jpg/, () => new Response(null, { status: 301, headers: { location: '/banners/moved.jpg' } }));
    const internal = 'https://artworks.thetvdb.com/banners/hop-internal.jpg';
    expect(await store.ensure({ source: 'tvdb', id: internal, url: internal })).toBeNull();
    expect(fake.calls.map((c) => c.url.host)).toEqual(['artworks.thetvdb.com']); // the internal hop was never requested
    const moved = 'https://artworks.thetvdb.com/banners/hop-ok.jpg';
    expect(await store.ensure({ source: 'tvdb', id: moved, url: moved })).toBe(store.keyFor({ source: 'tvdb', id: moved }));
    expect(fake.calls.at(-1)!.url.href).toBe('https://artworks.thetvdb.com/banners/moved.jpg');
  });

  it('enforces the download size limit while streaming (no or lying Content-Length)', async () => {
    const fake = await useFakeProviders(t, {});
    const store = new ImageStore(t.config.configDir, () => new HttpRequester({ fetch: fake.fetch, sleep: fake.sleep, baseDelayMs: 1 }), t.app.log, {
      keySecret: 'test-image-key-secret',
      maxDownloadBytes: 64 * 1024,
    });
    let pulled = 0;
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += 16 * 1024;
            controller.enqueue(new Uint8Array(16 * 1024));
            if (pulled > 10 * 1024 * 1024) controller.close();
          },
        }),
        { status: 200, headers: { 'content-type': 'image/jpeg' } },
      );
    fake.intercept(/huge-stream\.jpg/, endless);
    fake.intercept(/huge-declared\.jpg/, () => new Response(new Uint8Array(10), { status: 200, headers: { 'content-length': String(10 * 1024 * 1024) } }));
    const url = 'https://image.tmdb.org/t/p/original/huge-stream.jpg';
    expect(await store.ensure({ source: 'tmdb', id: '/huge-stream.jpg', url })).toBeNull();
    expect(pulled).toBeLessThan(256 * 1024); // gave up right after the limit
    expect(await store.ensure({ source: 'tmdb', id: '/huge-declared.jpg', url: 'https://image.tmdb.org/t/p/original/huge-declared.jpg' })).toBeNull();
    // A normal poster (the fake CDN's ~20 KB JPEG) is still fine with that limit.
    expect(await store.ensure({ source: 'tmdb', id: '/fine.jpg', url: 'https://image.tmdb.org/t/p/original/fine.jpg' })).not.toBeNull();
  });

  it('derives keys from a server secret, so they cannot be computed from public provider paths', () => {
    const img = { source: 'tmdb' as const, id: '/i9jJzvoXET4D9pOkoEwncSdNNER.jpg' };
    const key = metadataOf(t).images.keyFor(img);
    expect(key).toMatch(IMAGE_KEY_PATTERN);
    expect(key).toBe(metadataOf(t).images.keyFor({ ...img })); // stable
    expect(key).not.toBe(`tmdb_${createHash('sha1').update(img.id).digest('hex')}`);
    expect(key).not.toBe(imageKeyFor(img, imageKeySecretFrom('another-server-secret-another-server-secret')));
    expect(imageKeySecretFrom(t.config.jwtSecret)).not.toBe(t.config.jwtSecret);
  });

  it('only stores real images when downloading (content sniffing)', async () => {
    const fake = await useFakeProviders(t, {});
    fake.intercept(/evil\.jpg/, () => new Response('<?php echo 1; ?>', { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    const store = metadataOf(t).images;
    expect(await store.ensure({ source: 'tmdb', id: '/evil.jpg', url: 'https://image.tmdb.org/t/p/original/evil.jpg' })).toBeNull();
    const key = await store.ensure({ source: 'tmdb', id: '/good.png', url: 'https://image.tmdb.org/t/p/original/good.png' });
    expect(key).toBe(store.keyFor({ source: 'tmdb', id: '/good.png' }));
    // Concurrent ensures of the same image download once.
    const keys = await store.ensureMany([
      { source: 'tvdb', id: 'https://artworks.thetvdb.com/a.jpg', url: 'https://artworks.thetvdb.com/a.jpg' },
      { source: 'tvdb', id: 'https://artworks.thetvdb.com/a.jpg', url: 'https://artworks.thetvdb.com/a.jpg' },
      null,
    ]);
    expect(keys.size).toBe(1);
    expect(fake.callsTo(/artworks\.thetvdb\.com\/a\.jpg/)).toHaveLength(1);
    expect((await get(`${key}?w=92`)).statusCode).toBe(200);
  });
});
