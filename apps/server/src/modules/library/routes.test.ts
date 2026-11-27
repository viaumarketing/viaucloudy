import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminMediaFile, FsBrowseResponse, Library, MediaFilePage, ScanStatus } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, episodes, libraries, mediaFiles, titles } from '../../db/schema';
import { insertLibrary, mediaRoot, placeFile, placeVideo } from './test-support';

describe('library admin routes', () => {
  let t: TestContext;
  let root: string;
  let admin: TestUser;
  let n = 0;
  const fresh = (name: string) => path.join(root, `${++n}-${name}`);

  beforeAll(async () => {
    t = await createTestContext();
    root = await mediaRoot(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    t.jobs.autoRun = false;
    t.jobs.enqueued.length = 0;
    admin = await t.createUser({ role: 'admin' });
  });

  type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
  const req = (method: Method, url: string, payload?: unknown, token: string | null = admin.token) =>
    t.app.inject({ method, url: `/api/v1${url}`, payload: payload as object, headers: token ? t.bearer(token) : {} });
  const scanJobs = () => t.jobs.enqueued.filter((j) => j.name === 'library.scan');

  /** Creates a library through the API and runs the queued initial scan. */
  async function createAndScan(body: Record<string, unknown>): Promise<Library> {
    const res = await req('POST', '/admin/libraries', body);
    expect(res.statusCode).toBe(200);
    const lib = res.json<Library>();
    await t.jobs.run('library.scan', { libraryId: lib.id });
    return lib;
  }

  describe('auth', () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const endpoints: Array<[Method, string, unknown?]> = [
      ['GET', '/admin/libraries'],
      ['GET', `/admin/libraries/${id}`],
      ['POST', '/admin/libraries', { name: 'x', type: 'movies', paths: ['/media'] }],
      ['PATCH', `/admin/libraries/${id}`, { name: 'x' }],
      ['DELETE', `/admin/libraries/${id}`],
      ['POST', `/admin/libraries/${id}/scan`, {}],
      ['POST', '/admin/libraries/scan-all'],
      ['GET', '/admin/libraries/scan-status'],
      ['GET', '/admin/fs/browse'],
      ['GET', '/admin/media-files'],
      ['POST', `/admin/media-files/${id}/assign`, { titleId: id }],
      ['POST', `/admin/media-files/${id}/ignore`],
    ];

    it.each(endpoints)('%s %s requires an admin', async (method, url, body) => {
      expect((await req(method, url, body, null)).statusCode).toBe(401);
      const user = await t.createUser({ role: 'user' });
      const res = await req(method, url, body, user.token);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('forbidden');
    });

    it('lets owners in too', async () => {
      const owner = await t.createUser({ role: 'owner' });
      expect((await req('GET', '/admin/libraries', undefined, owner.token)).statusCode).toBe(200);
    });
  });

  describe('libraries CRUD', () => {
    it('creates a library with defaults, queues the initial scan and audits it', async () => {
      const dir = fresh('movies');
      await mkdir(dir, { recursive: true });
      const res = await req('POST', '/admin/libraries', { name: 'Movies', type: 'movies', paths: [`${dir}/`] });
      expect(res.statusCode).toBe(200);
      const lib = res.json<Library>();
      expect(lib).toMatchObject({
        name: 'Movies',
        type: 'movies',
        paths: [dir],
        metadataProvider: 'tmdb',
        language: 'en',
        country: 'US',
        isEnabled: true,
        watchForChanges: true,
        scanIntervalMinutes: 360,
        titleCount: 0,
        fileCount: 0,
        unmatchedCount: 0,
        missingCount: 0,
        totalSizeBytes: 0,
        lastScanStartedAt: null,
        scan: { libraryId: lib.id, state: 'queued' },
      });
      expect(scanJobs()).toEqual([{ name: 'library.scan', data: { libraryId: lib.id, full: false } }]);
      const audits = await t.db.select().from(auditLog).where(eq(auditLog.action, 'library.create'));
      expect(audits).toHaveLength(1);
      expect(audits[0]!.actorUserId).toBe(admin.user.id);

      const animeDir = fresh('anime');
      mkdirSync(animeDir, { recursive: true });
      const shows = await req('POST', '/admin/libraries', {
        name: 'Anime',
        type: 'shows',
        paths: [animeDir],
        language: 'ja',
        country: 'jp',
        scanIntervalMinutes: 0,
        watchForChanges: false,
      });
      expect(shows.statusCode).toBe(200);
      expect(shows.json<Library>()).toMatchObject({ metadataProvider: 'tvdb', language: 'ja', country: 'JP', scanIntervalMinutes: 0, sortOrder: 1 });
    });

    it.each([
      [{ paths: ['relative/path'] }, 400, 'not_absolute'],
      [{ paths: ['/etc'] }, 400, 'outside_roots'],
      [{ paths: ['__ROOT__/../../etc'] }, 400, 'traversal'],
      [{ paths: ['__ROOT__/does-not-exist'] }, 400, 'not_found'],
      [{ paths: ['__ROOT__/a-file.mkv'] }, 400, 'not_directory'],
      [{ paths: ['__ROOT__/escape-link'] }, 400, 'outside_roots'],
      [{ paths: [] }, 400, undefined],
      [{ name: '' }, 400, undefined],
      [{ type: 'music' }, 400, undefined],
      [{ scanIntervalMinutes: 5 }, 400, undefined],
      [{ language: 'english' }, 400, undefined],
    ])('rejects invalid input %j', async (override, status, reason) => {
      await placeFile(`${root}/a-file.mkv`);
      const outside = mkdtempSync(path.join(tmpdir(), 'vc-outside-'));
      if (!existsSync(`${root}/escape-link`)) await symlink(outside, `${root}/escape-link`);
      const ok = fresh('valid');
      await mkdir(ok, { recursive: true });
      const body = { name: 'Lib', type: 'movies', paths: [ok], ...override };
      if (body.paths) body.paths = (body.paths as string[]).map((p) => p.replace('__ROOT__', root));
      const res = await req('POST', '/admin/libraries', body);
      expect(res.statusCode).toBe(status);
      expect(res.json().error.code).toBe('validation_failed');
      if (reason) expect(res.json().error.details.reason).toBe(reason);
      expect(await t.db.select().from(libraries)).toEqual([]);
    });

    it('rejects paths overlapping another library (409) or each other (400)', async () => {
      const dir = fresh('overlap');
      await mkdir(`${dir}/sub`, { recursive: true });
      expect((await req('POST', '/admin/libraries', { name: 'A', type: 'movies', paths: [dir] })).statusCode).toBe(200);
      const res = await req('POST', '/admin/libraries', { name: 'B', type: 'shows', paths: [`${dir}/sub`] });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('conflict');
      const solo = fresh('nested');
      await mkdir(`${solo}/inner`, { recursive: true });
      const nested = await req('POST', '/admin/libraries', { name: 'C', type: 'shows', paths: [solo, `${solo}/inner`] });
      expect(nested.statusCode).toBe(400);
      expect(nested.json().error.details.reason).toBe('nested');
    });

    it('refuses a symlinked alias of another library folder (realpath overlap)', async () => {
      const real = fresh('alias-real');
      await mkdir(`${real}/inner`, { recursive: true });
      expect((await req('POST', '/admin/libraries', { name: 'A', type: 'movies', paths: [real] })).statusCode).toBe(200);
      const alias = fresh('alias-link');
      await symlink(real, alias);
      const res = await req('POST', '/admin/libraries', { name: 'B', type: 'movies', paths: [alias] });
      expect(res.statusCode).toBe(409);
      const inner = fresh('alias-inner');
      await symlink(`${real}/inner`, inner);
      expect((await req('POST', '/admin/libraries', { name: 'C', type: 'movies', paths: [inner] })).statusCode).toBe(409);
      // Within one request too.
      const other = fresh('alias-solo');
      await mkdir(other, { recursive: true });
      const twin = fresh('alias-solo-link');
      await symlink(other, twin);
      const nested = await req('POST', '/admin/libraries', { name: 'D', type: 'movies', paths: [other, twin] });
      expect(nested.statusCode).toBe(400);
      expect(nested.json().error.details.reason).toBe('nested');
    });

    it('moves a folder from one library to another: the new library takes the files over', async () => {
      const keep = fresh('move-keep');
      const moving = fresh('move-moving');
      await placeVideo(`${keep}/Stay (2001)/Stay (2001).mkv`);
      await placeVideo(`${moving}/Kids Film (2015)/Kids Film (2015).mkv`);
      const a = await createAndScan({ name: 'Movies', type: 'movies', paths: [keep, moving] });
      const movingFile = (await t.db.select().from(mediaFiles).where(eq(mediaFiles.libraryId, a.id))).find((f) => f.path.startsWith(moving))!;
      const oldTitleId = movingFile.titleId!;

      // 1. Drop the folder from A: its files are flagged missing and the emptied title hidden right away.
      const patched = await req('PATCH', `/admin/libraries/${a.id}`, { paths: [keep] });
      expect(patched.json<Library>()).toMatchObject({ fileCount: 1, missingCount: 1 });
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, oldTitleId) }))!.isHidden).toBe(true);

      // 2. A new library now holds the folder: its first scan takes the row over (same id, new library/title).
      const b = await createAndScan({ name: 'Kids', type: 'movies', paths: [moving] });
      const taken = (await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, movingFile.id)))[0]!;
      expect(taken).toMatchObject({ libraryId: b.id, isMissing: false, matchStatus: 'matched', videoCodec: 'h264' });
      expect(taken.titleId).not.toBe(oldTitleId);
      const bTitles = await t.db.select().from(titles).where(eq(titles.libraryId, b.id));
      expect(bTitles.map((x) => [x.id, x.title])).toEqual([[taken.titleId, 'Kids Film']]);
      expect((await req('GET', `/admin/libraries/${a.id}`)).json<Library>()).toMatchObject({ fileCount: 1, missingCount: 0 });
      expect((await req('GET', `/admin/libraries/${b.id}`)).json<Library>()).toMatchObject({ fileCount: 1, titleCount: 1 });

      // 3. Rescanning A does not take it back (the path is outside A now).
      await t.jobs.run('library.scan', { libraryId: a.id });
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, movingFile.id)))[0]!.libraryId).toBe(b.id);
    });

    it('lists libraries with counts and scan status', async () => {
      const dir = fresh('counts');
      await placeVideo(`${dir}/A (2001)/A (2001).mkv`);
      await placeVideo(`${dir}/B (2002)/B (2002).mkv`);
      await placeFile(`${dir}/C (2003)/C (2003).mkv`, 'broken');
      const lib = await createAndScan({ name: 'Movies', type: 'movies', paths: [dir] });
      const showsDir = fresh('counts-shows');
      await placeVideo(`${showsDir}/Show/Season 1/random clip.mkv`);
      const shows = await createAndScan({ name: 'Shows', type: 'shows', paths: [showsDir] });

      const list = (await req('GET', '/admin/libraries')).json<Library[]>();
      expect(list.map((l) => l.name)).toEqual(['Movies', 'Shows']);
      const m = list[0]!;
      expect(m).toMatchObject({ id: lib.id, titleCount: 3, fileCount: 3, unmatchedCount: 0, missingCount: 0, scan: { state: 'idle' } });
      expect(m.totalSizeBytes).toBeGreaterThan(1000);
      expect(m.scan.lastSummary).toMatchObject({ filesAdded: 3, errors: 1 });
      expect(m.lastScanCompletedAt).not.toBeNull();
      expect(list[1]).toMatchObject({ id: shows.id, titleCount: 0, fileCount: 1, unmatchedCount: 1 });

      const one = await req('GET', `/admin/libraries/${lib.id}`);
      expect(one.json<Library>()).toMatchObject({ id: lib.id, titleCount: 3 });
      expect((await req('GET', '/admin/libraries/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      expect((await req('GET', '/admin/libraries/not-a-uuid')).statusCode).toBe(400);

      const status = (await req('GET', '/admin/libraries/scan-status')).json<ScanStatus[]>();
      expect(status.map((s) => s.libraryId)).toEqual([lib.id, shows.id]);
    });

    it('updates a library; path changes queue a scan; the type cannot change', async () => {
      const dir = fresh('patch');
      const other = fresh('patch-2');
      await mkdir(dir, { recursive: true });
      await mkdir(other, { recursive: true });
      const lib = (await req('POST', '/admin/libraries', { name: 'Old', type: 'movies', paths: [dir] })).json<Library>();
      await t.jobs.run('library.scan', { libraryId: lib.id });
      t.jobs.enqueued.length = 0;

      let res = await req('PATCH', `/admin/libraries/${lib.id}`, { name: 'New', scanIntervalMinutes: 60, type: 'shows', country: 'gb' });
      expect(res.statusCode).toBe(200);
      expect(res.json<Library>()).toMatchObject({ name: 'New', type: 'movies', scanIntervalMinutes: 60, country: 'GB' });
      expect(scanJobs()).toEqual([]);

      res = await req('PATCH', `/admin/libraries/${lib.id}`, { paths: [dir, other] });
      expect(res.json<Library>().paths).toEqual([dir, other]);
      expect(scanJobs()).toHaveLength(1);

      expect((await req('PATCH', `/admin/libraries/${lib.id}`, { paths: ['/etc'] })).statusCode).toBe(400);
      expect((await req('PATCH', `/admin/libraries/${lib.id}`, { scanIntervalMinutes: 3 })).statusCode).toBe(400);
      expect((await req('PATCH', '/admin/libraries/00000000-0000-4000-8000-000000000000', { name: 'x' })).statusCode).toBe(404);
    });

    it('deletes a library and its catalog rows but never the files', async () => {
      const dir = fresh('delete');
      const file = `${dir}/Keep Me (2001)/Keep Me (2001).mkv`;
      await placeVideo(file);
      const lib = await createAndScan({ name: 'Movies', type: 'movies', paths: [dir] });
      expect(await t.db.select().from(titles)).toHaveLength(1);
      const res = await req('DELETE', `/admin/libraries/${lib.id}`);
      expect(res.json()).toEqual({ ok: true });
      expect(await t.db.select().from(libraries)).toEqual([]);
      expect(await t.db.select().from(titles)).toEqual([]);
      expect(await t.db.select().from(mediaFiles)).toEqual([]);
      expect(existsSync(file)).toBe(true);
      expect((await req('DELETE', `/admin/libraries/${lib.id}`)).statusCode).toBe(404);
    });

    it('queues scans for one library (full) or all enabled libraries', async () => {
      const a = await insertLibrary(t, { type: 'movies', paths: [fresh('a')] });
      const b = await insertLibrary(t, { type: 'shows', paths: [fresh('b')] });
      await insertLibrary(t, { type: 'movies', paths: [fresh('c')], isEnabled: false });
      expect((await req('POST', `/admin/libraries/${a.id}/scan`, { full: true })).json()).toEqual({ ok: true });
      expect(scanJobs()).toEqual([{ name: 'library.scan', data: { libraryId: a.id, full: true } }]);
      expect((await req('POST', '/admin/libraries/00000000-0000-4000-8000-000000000000/scan', {})).statusCode).toBe(404);
      // The body is optional.
      expect((await req('POST', `/admin/libraries/${b.id}/scan`)).statusCode).toBe(200);
      t.jobs.enqueued.length = 0;
      await t.jobs.run('library.scan', { libraryId: b.id });

      t.jobs.enqueued.length = 0;
      expect((await req('POST', '/admin/libraries/scan-all')).json()).toEqual({ ok: true });
      // `a` is still queued (deduplicated); `b` gets a job; the disabled library is skipped.
      expect(scanJobs().map((j) => (j.data as { libraryId: string }).libraryId)).toEqual([b.id]);
      const status = (await req('GET', '/admin/libraries/scan-status')).json<ScanStatus[]>();
      expect(status.filter((s) => s.state === 'queued').map((s) => s.libraryId).sort()).toEqual([a.id, b.id].sort());
    });
  });

  describe('folder browser', () => {
    it('lists the roots, then folders with media counts, confined to MEDIA_ROOTS', async () => {
      const base = fresh('browse');
      await placeVideo(`${base}/Movies/Alien (1979)/Alien (1979).mkv`);
      await placeVideo(`${base}/Movies/Alien (1979)/Alien (1979) - 4K.mkv`);
      await placeVideo(`${base}/Movies/Alien (1979)/Alien-sample.mkv`);
      await placeVideo(`${base}/Movies/loose.mp4`);
      await mkdir(`${base}/Shows`, { recursive: true });
      await mkdir(`${base}/@eaDir`, { recursive: true });
      await mkdir(`${base}/.hidden`, { recursive: true });
      await symlink(`${base}/Shows`, `${base}/Linked Shows`);
      const outside = mkdtempSync(path.join(tmpdir(), 'vc-outside-'));
      await symlink(outside, `${base}/Escape`);

      const top = (await req('GET', '/admin/fs/browse')).json<FsBrowseResponse>();
      expect(top).toMatchObject({ path: null, parent: null, roots: [root], mediaFileCount: 0 });
      // (other tests drop loose files into the root, so only the shape of its count is stable here)
      expect(top.entries).toEqual([{ name: root, path: root, isDirectory: true, mediaFileCount: expect.any(Number) }]);

      const atRoot = (await req('GET', `/admin/fs/browse?path=${encodeURIComponent(root)}`)).json<FsBrowseResponse>();
      expect(atRoot.parent).toBeNull();
      expect(atRoot.entries.map((e) => e.name)).toContain(path.basename(base));

      const res = await req('GET', `/admin/fs/browse?path=${encodeURIComponent(base)}`);
      expect(res.statusCode).toBe(200);
      const listing = res.json<FsBrowseResponse>();
      expect(listing).toMatchObject({ path: base, parent: root, roots: [root] });
      expect(listing.entries.map((e) => e.name)).toEqual(['Linked Shows', 'Movies', 'Shows']);

      const movies = (await req('GET', `/admin/fs/browse?path=${encodeURIComponent(`${base}/Movies`)}`)).json<FsBrowseResponse>();
      expect(movies.mediaFileCount).toBe(1);
      expect(movies.entries).toEqual([{ name: 'Alien (1979)', path: `${base}/Movies/Alien (1979)`, isDirectory: true, mediaFileCount: 2 }]);
    });

    it.each([
      ['/etc', 403],
      ['/', 403],
      ['__ROOT__/../', 400],
      ['__ROOT__/x/../../etc', 400],
      ['__ROOT__/escape-dir', 403],
      ['__ROOT__/missing-folder', 404],
      ['__ROOT__/plain-file.mkv', 400],
      ['relative/path', 400],
    ])('rejects %s with %i', async (p, status) => {
      if (!existsSync(`${root}/escape-dir`)) await symlink(mkdtempSync(path.join(tmpdir(), 'vc-outside-')), `${root}/escape-dir`);
      await placeFile(`${root}/plain-file.mkv`);
      const res = await req('GET', `/admin/fs/browse?path=${encodeURIComponent(p.replace('__ROOT__', root))}`);
      expect(res.statusCode).toBe(status);
    });
  });

  describe('media files', () => {
    async function scannedFixture() {
      const movieDir = fresh('mf-movies');
      await placeVideo(`${movieDir}/Alien (1979)/Alien (1979).mkv`);
      await placeVideo(`${movieDir}/Aliens (1986)/Aliens (1986).mkv`);
      await placeVideo(`${movieDir}/Gone (2001)/Gone (2001).mkv`);
      const movies = await createAndScan({ name: 'Movies', type: 'movies', paths: [movieDir] });
      const showDir = fresh('mf-shows');
      await placeVideo(`${showDir}/Lost (2004)/Season 01/Lost - S01E01.mkv`);
      await placeVideo(`${showDir}/Lost (2004)/Season 01/mystery clip.mkv`);
      const shows = await createAndScan({ name: 'Shows', type: 'shows', paths: [showDir] });
      const all = await t.db.select().from(mediaFiles).orderBy(asc(mediaFiles.path));
      const ts = await t.db.select().from(titles);
      const byName = (name: string) => ts.find((x) => x.title === name)!;
      const fileOf = (suffix: string) => all.find((f) => f.path.endsWith(suffix))!;
      return { movies, shows, movieDir, showDir, byName, fileOf };
    }

    it('lists files with status filters, search and cursor pagination', async () => {
      const { movies, shows, fileOf } = await scannedFixture();
      await t.db.update(mediaFiles).set({ isMissing: true }).where(eq(mediaFiles.id, fileOf('Gone (2001).mkv').id));

      const all = (await req('GET', '/admin/media-files')).json<MediaFilePage>();
      expect(all.items).toHaveLength(5);
      expect(all.nextCursor).toBeNull();
      const alien = all.items.find((i) => i.path.endsWith('Alien (1979).mkv'))!;
      expect(alien).toMatchObject({
        libraryId: movies.id,
        matchStatus: 'matched',
        videoCodec: 'h264',
        width: 320,
        height: 180,
        hdr: 'sdr',
        isMissing: false,
        title: { title: 'Alien', type: 'movie', year: 1979 },
        episode: null,
        parsed: { kind: 'movie', title: 'Alien', year: 1979 },
      });
      expect(alien.durationMs).toBeGreaterThan(1500);
      const lost = all.items.find((i) => i.path.endsWith('Lost - S01E01.mkv'))!;
      expect(lost.episode).toMatchObject({ seasonNumber: 1, episodeNumber: 1, name: 'Episode 1' });

      const unmatched = (await req('GET', '/admin/media-files?status=unmatched')).json<MediaFilePage>();
      expect(unmatched.items.map((i) => path.basename(i.path))).toEqual(['mystery clip.mkv']);
      expect(unmatched.items[0]!.parsed).toMatchObject({ kind: 'unknown', reason: 'no_episode' });
      const missing = (await req('GET', '/admin/media-files?status=missing')).json<MediaFilePage>();
      expect(missing.items.map((i) => path.basename(i.path))).toEqual(['Gone (2001).mkv']);
      const byLib = (await req('GET', `/admin/media-files?libraryId=${shows.id}`)).json<MediaFilePage>();
      expect(byLib.items).toHaveLength(2);
      const search = (await req('GET', `/admin/media-files?q=${encodeURIComponent('aliens (')}`)).json<MediaFilePage>();
      expect(search.items.map((i) => path.basename(i.path))).toEqual(['Aliens (1986).mkv']);
      expect((await req('GET', '/admin/media-files?q=100%25')).json<MediaFilePage>().items).toEqual([]);

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: MediaFilePage = (await req('GET', `/admin/media-files?limit=2${cursor ? `&cursor=${cursor}` : ''}`)).json<MediaFilePage>();
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((i: AdminMediaFile) => i.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all.items.map((i) => i.id));
      expect(new Set(seen).size).toBe(5);

      expect((await req('GET', '/admin/media-files?status=bogus')).statusCode).toBe(400);
      expect((await req('GET', '/admin/media-files?cursor=%%%')).statusCode).toBe(400);
    });

    it('assigns an unmatched file to a show episode (creating it) and keeps it across rescans', async () => {
      const { shows, byName, fileOf } = await scannedFixture();
      const lost = byName('Lost');
      const clip = fileOf('mystery clip.mkv');
      t.jobs.enqueued.length = 0;

      let res = await req('POST', `/admin/media-files/${clip.id}/assign`, { titleId: lost.id });
      expect(res.statusCode).toBe(400);
      res = await req('POST', `/admin/media-files/${clip.id}/assign`, { titleId: lost.id, seasonNumber: 0, episodeNumber: 7 });
      expect(res.json()).toEqual({ ok: true });
      const ep = await t.db.query.episodes.findFirst({ where: (e, { and, eq }) => and(eq(e.titleId, lost.id), eq(e.seasonNumber, 0), eq(e.episodeNumber, 7)) });
      expect(ep).toBeTruthy();
      const updated = (await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, clip.id)))[0]!;
      expect(updated).toMatchObject({ titleId: lost.id, episodeId: ep!.id, matchStatus: 'matched' });
      expect(updated.parsedInfo).toMatchObject({ manual: true, seasonNumber: 0, episodeNumbers: [7] });
      expect(t.jobs.enqueued).toContainEqual({ name: 'metadata.refresh-title', data: { titleId: lost.id } });

      await t.jobs.run('library.scan', { libraryId: shows.id, full: true });
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, clip.id)))[0]).toMatchObject({
        titleId: lost.id,
        episodeId: ep!.id,
        matchStatus: 'matched',
      });
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'media_file.assign'))).toHaveLength(1);
    });

    it('re-assigns a movie file; the emptied title is hidden', async () => {
      const { byName, fileOf, movies } = await scannedFixture();
      const aliens = fileOf('Aliens (1986).mkv');
      const alien = byName('Alien');
      const old = new Date('2020-01-01T00:00:00Z');
      await t.db.update(titles).set({ lastMediaAddedAt: old }).where(eq(titles.id, alien.id));
      // A missing file does not make the title "recently added".
      const gone = fileOf('Gone (2001).mkv');
      await t.db.update(mediaFiles).set({ isMissing: true }).where(eq(mediaFiles.id, gone.id));
      expect((await req('POST', `/admin/media-files/${gone.id}/assign`, { titleId: alien.id })).statusCode).toBe(200);
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, alien.id) }))!.lastMediaAddedAt).toEqual(old);
      const res = await req('POST', `/admin/media-files/${aliens.id}/assign`, { titleId: alien.id });
      expect(res.json()).toEqual({ ok: true });
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, alien.id) }))!.lastMediaAddedAt!.getTime()).toBeGreaterThan(old.getTime());
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, byName('Aliens').id) }))!.isHidden).toBe(true);
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, aliens.id)))[0]!.titleId).toBe(alien.id);
      // A rescan does not undo the manual assignment.
      await t.jobs.run('library.scan', { libraryId: movies.id });
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, aliens.id)))[0]!.titleId).toBe(alien.id);
    });

    it('linking an unreadable file does not make the title "recently added"', async () => {
      const { byName, fileOf } = await scannedFixture();
      const aliens = fileOf('Aliens (1986).mkv');
      const alien = byName('Alien');
      const old = new Date('2020-01-01T00:00:00Z');
      await t.db.update(titles).set({ lastMediaAddedAt: old }).where(eq(titles.id, alien.id));
      await t.db.update(mediaFiles).set({ probeError: 'ffprobe: invalid data' }).where(eq(mediaFiles.id, aliens.id));
      expect((await req('POST', `/admin/media-files/${aliens.id}/assign`, { titleId: alien.id })).statusCode).toBe(200);
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, alien.id) }))!.lastMediaAddedAt).toEqual(old);
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, aliens.id)))[0]!.titleId).toBe(alien.id);
    });

    it('validates assignments', async () => {
      const { byName, fileOf } = await scannedFixture();
      const movieFile = fileOf('Alien (1979).mkv');
      const unknownId = '00000000-0000-4000-8000-000000000000';
      const cases: Array<[string, unknown, number]> = [
        [movieFile.id, { titleId: byName('Aliens').id, seasonNumber: 1, episodeNumber: 1 }, 400], // movie + episode
        [movieFile.id, { titleId: byName('Lost').id, seasonNumber: 1, episodeNumber: 1 }, 400], // other library
        [movieFile.id, { titleId: unknownId }, 404],
        [unknownId, { titleId: byName('Alien').id }, 404],
        [movieFile.id, { titleId: 'nope' }, 400],
        [movieFile.id, { titleId: byName('Lost').id, seasonNumber: -1, episodeNumber: 1 }, 400],
      ];
      for (const [fileId, body, status] of cases) {
        expect((await req('POST', `/admin/media-files/${fileId}/assign`, body)).statusCode).toBe(status);
      }
      expect(await t.db.select().from(episodes).where(eq(episodes.titleId, byName('Lost').id))).toHaveLength(1);
    });

    it('ignores a file: unlinked, not counted, hidden title, stays ignored on rescans', async () => {
      const { byName, fileOf, movies } = await scannedFixture();
      const gone = fileOf('Gone (2001).mkv');
      expect((await req('POST', `/admin/media-files/${gone.id}/ignore`)).json()).toEqual({ ok: true });
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, gone.id)))[0]).toMatchObject({
        matchStatus: 'ignored',
        titleId: null,
        episodeId: null,
      });
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, byName('Gone').id) }))!.isHidden).toBe(true);
      await t.jobs.run('library.scan', { libraryId: movies.id, full: true });
      expect((await t.db.select().from(mediaFiles).where(eq(mediaFiles.id, gone.id)))[0]!.matchStatus).toBe('ignored');
      const lib = (await req('GET', `/admin/libraries/${movies.id}`)).json<Library>();
      expect(lib.fileCount).toBe(2);
      const ignored = (await req('GET', '/admin/media-files?status=ignored')).json<MediaFilePage>();
      expect(ignored.items.map((i) => i.id)).toEqual([gone.id]);
      expect((await req('POST', '/admin/media-files/00000000-0000-4000-8000-000000000000/ignore')).statusCode).toBe(404);
    });
  });
});
