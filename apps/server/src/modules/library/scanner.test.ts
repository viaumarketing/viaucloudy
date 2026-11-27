import { mkdir, rename, rm, symlink, truncate } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { episodes, externalSubtitles, libraries, mediaFiles, seasons, titles } from '../../db/schema';
import { FfprobeProber, type ProbeResult, type Prober } from './probe';
import { runLibraryScan, ScanAbortedError, type ScannerDeps } from './scanner';
import type { LibraryServiceImpl } from './service';
import { insertLibrary, mediaRoot, mtimeOf, placeFile, placeSrt, placeVideo } from './test-support';

describe('library scanner', () => {
  let t: TestContext;
  let root: string;
  let n = 0;
  /** A fresh folder per test (the media root persists across tests of this file). */
  const fresh = (name: string) => path.join(root, `${++n}-${name}`);
  const service = () => t.app.services.library as LibraryServiceImpl;
  const metadataJobs = () =>
    t.jobs.enqueued.filter((j) => j.name === 'metadata.refresh-title').map((j) => (j.data as { titleId: string }).titleId);

  beforeAll(async () => {
    t = await createTestContext();
    root = await mediaRoot(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    t.jobs.autoRun = false; // inspect queued jobs instead of running other modules' handlers
    t.jobs.enqueued.length = 0;
  });

  const filesOf = (libraryId: string) =>
    t.db.select().from(mediaFiles).where(eq(mediaFiles.libraryId, libraryId)).orderBy(asc(mediaFiles.path));
  const titlesOf = (libraryId: string) =>
    t.db.select().from(titles).where(eq(titles.libraryId, libraryId)).orderBy(asc(titles.sortTitle));
  const fileAt = async (p: string) => (await t.db.select().from(mediaFiles).where(eq(mediaFiles.path, p)))[0];

  it('scans a movie library: titles, probe data, sidecar subtitles, multi-part, ignored files', async () => {
    const dir = fresh('movies');
    const inception = `${dir}/Inception (2010) {tmdb-27205}`;
    await placeVideo(`${inception}/Inception (2010).mkv`, 'long');
    await placeSrt(`${inception}/Inception (2010).en.srt`);
    await placeSrt(`${inception}/Inception (2010).spa.forced.srt`);
    await placeSrt(`${inception}/Inception (2010).en.sdh.ass`);
    await placeVideo(`${inception}/Sample/inception-sample.mkv`);
    await placeVideo(`${inception}/Inception (2010)-trailer.mkv`);
    await placeVideo(`${inception}/Featurettes/Making of.mkv`);
    await placeVideo(`${dir}/Blade.Runner.2049.2017.1080p.BluRay.x264-GRP/blade.runner.2049.2017.1080p.bluray.x264-grp.mp4`, 'mp4');
    await placeVideo(`${dir}/Heat (1995) [imdbid-tt0113277].mkv`);
    await placeVideo(`${dir}/Kill Bill (2003)/Kill Bill (2003) - part1.mkv`);
    await placeVideo(`${dir}/Kill Bill (2003)/Kill Bill (2003) - part2.mkv`);
    await placeFile(`${dir}/Broken (2020)/Broken (2020).mkv`, 'definitely not a video');
    await placeVideo(`${dir}/@eaDir/Heat (1995).mkv/SYNOVIDEO.mkv`);
    await placeVideo(`${dir}/#recycle/Old (1990).mkv`);
    await placeVideo(`${dir}/.hidden/Secret (2001).mkv`);
    await placeFile(`${dir}/Inception (2010) {tmdb-27205}/.DS_Store`);

    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    const summary = await t.app.services.library.scanLibrary(lib.id);
    expect(summary).toMatchObject({ libraryId: lib.id, filesSeen: 6, filesAdded: 6, filesUpdated: 0, filesMissing: 0, titlesAdded: 5, errors: 1 });

    const ts = await titlesOf(lib.id);
    expect(ts.map((x) => [x.title, x.year, x.type, x.metadataStatus, x.isHidden])).toEqual([
      ['Blade Runner 2049', 2017, 'movie', 'pending', false],
      ['Broken', 2020, 'movie', 'pending', false],
      ['Heat', 1995, 'movie', 'pending', false],
      ['Inception', 2010, 'movie', 'pending', false],
      ['Kill Bill', 2003, 'movie', 'pending', false],
    ]);
    const byTitle = Object.fromEntries(ts.map((x) => [x.title, x]));
    expect(byTitle.Inception).toMatchObject({ tmdbId: 27205, folderPath: inception, metadataProvider: 'tmdb', sortTitle: 'inception' });
    expect(byTitle.Heat).toMatchObject({ imdbId: 'tt0113277', folderPath: `${dir}/Heat (1995) [imdbid-tt0113277].mkv` });
    expect(byTitle.Inception!.lastMediaAddedAt).toBeInstanceOf(Date);

    const files = await filesOf(lib.id);
    expect(files).toHaveLength(6);
    expect(files.every((f) => !f.path.includes('sample') && !f.path.includes('@eaDir') && !f.path.includes('#recycle'))).toBe(true);
    const inc = files.find((f) => f.path.endsWith('Inception (2010).mkv'))!;
    expect(inc).toMatchObject({
      titleId: byTitle.Inception!.id,
      episodeId: null,
      matchStatus: 'matched',
      container: 'matroska,webm',
      videoCodec: 'h264',
      width: 426,
      height: 240,
      hdr: 'sdr',
      isMissing: false,
      probeError: null,
    });
    expect(inc.durationMs).toBeGreaterThan(2500);
    expect(inc.audioStreams.map((a) => a.language)).toEqual(['en', 'es']);
    expect(inc.parsedInfo).toMatchObject({ kind: 'movie', title: 'Inception', year: 2010, tmdbId: 27205, groupKey: inception });

    const killBill = files.filter((f) => f.titleId === byTitle['Kill Bill']!.id);
    expect(killBill.map((f) => f.parsedInfo.part)).toEqual([1, 2]);

    const broken = files.find((f) => f.path.includes('Broken'))!;
    expect(broken.probeError).toBeTruthy();
    expect(broken.videoCodec).toBeNull();

    const blade = files.find((f) => f.titleId === byTitle['Blade Runner 2049']!.id)!;
    expect(blade).toMatchObject({ container: 'mov,mp4,m4a,3gp,3g2,mj2' });
    expect(blade.subtitleStreams).toEqual([expect.objectContaining({ codec: 'mov_text', language: 'en', isText: true })]);

    const subs = await t.db.select().from(externalSubtitles).where(eq(externalSubtitles.mediaFileId, inc.id)).orderBy(asc(externalSubtitles.path));
    expect(subs.map((s) => [path.basename(s.path), s.format, s.language, s.isForced, s.isHearingImpaired])).toEqual([
      ['Inception (2010).en.sdh.ass', 'ass', 'en', false, true],
      ['Inception (2010).en.srt', 'srt', 'en', false, false],
      ['Inception (2010).spa.forced.srt', 'srt', 'es', true, false],
    ]);

    // Every new title gets a (deduplicated) metadata refresh job.
    expect(new Set(metadataJobs())).toEqual(new Set(ts.map((x) => x.id)));
    const libRow = await t.db.query.libraries.findFirst({ where: eq(libraries.id, lib.id) });
    expect(libRow!.lastScanStartedAt).toBeInstanceOf(Date);
    expect(libRow!.lastScanCompletedAt).toBeInstanceOf(Date);
    expect(service().statusOf(lib.id)).toMatchObject({ state: 'idle', lastSummary: summary });
  });

  it('scans a show library: seasons, specials, multi-episode files, unmatched files', async () => {
    const dir = fresh('shows');
    const bb = `${dir}/Breaking Bad (2008) {tvdb-81189}`;
    await placeVideo(`${bb}/Season 01/Breaking Bad - S01E01 - Pilot.mkv`);
    await placeSrt(`${bb}/Season 01/Breaking Bad - S01E01 - Pilot.en.srt`);
    await placeVideo(`${bb}/Season 01/Breaking Bad - S01E02E03.mkv`);
    await placeVideo(`${bb}/Season 02/Breaking Bad - S02E01.mkv`);
    await placeVideo(`${bb}/Season 02/2x02 - Grilled.mkv`);
    await placeVideo(`${bb}/Specials/Breaking Bad - S00E01 - Minisode.mkv`);
    await placeVideo(`${bb}/Season 01/behind the camera.mkv`);
    await placeVideo(`${bb}/Featurettes/making-of.mkv`);
    await placeVideo(`${dir}/The Office (US)/Season 1/01 - Pilot.mkv`);

    const lib = await insertLibrary(t, { type: 'shows', paths: [dir] });
    const summary = await t.app.services.library.scanLibrary(lib.id);
    expect(summary).toMatchObject({ filesSeen: 7, filesAdded: 7, titlesAdded: 2, errors: 0 });

    const ts = await titlesOf(lib.id);
    expect(ts.map((x) => [x.title, x.year, x.type, x.tvdbId, x.metadataProvider])).toEqual([
      ['Breaking Bad', 2008, 'show', 81189, 'tvdb'],
      ['The Office (US)', null, 'show', null, 'tvdb'],
    ]);
    const show = ts[0]!;
    const ss = await t.db.select().from(seasons).where(eq(seasons.titleId, show.id)).orderBy(asc(seasons.seasonNumber));
    expect(ss.map((s) => [s.seasonNumber, s.name])).toEqual([
      [0, 'Specials'],
      [1, 'Season 1'],
      [2, 'Season 2'],
    ]);
    const eps = await t.db
      .select()
      .from(episodes)
      .where(eq(episodes.titleId, show.id))
      .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber));
    expect(eps.map((e) => [e.seasonNumber, e.episodeNumber, e.name])).toEqual([
      [0, 1, 'Episode 1'],
      [1, 1, 'Episode 1'],
      [1, 2, 'Episode 2'],
      [1, 3, 'Episode 3'],
      [2, 1, 'Episode 1'],
      [2, 2, 'Episode 2'],
    ]);
    const epId = (s: number, e: number) => eps.find((x) => x.seasonNumber === s && x.episodeNumber === e)!.id;

    const multi = await fileAt(`${bb}/Season 01/Breaking Bad - S01E02E03.mkv`);
    expect(multi).toMatchObject({ titleId: show.id, episodeId: epId(1, 2), matchStatus: 'matched' });
    expect(multi!.parsedInfo).toMatchObject({ kind: 'episode', seasonNumber: 1, episodeNumbers: [2, 3] });
    expect(await fileAt(`${bb}/Specials/Breaking Bad - S00E01 - Minisode.mkv`)).toMatchObject({ episodeId: epId(0, 1) });
    expect(await fileAt(`${bb}/Season 02/2x02 - Grilled.mkv`)).toMatchObject({ episodeId: epId(2, 2) });

    const unmatched = await fileAt(`${bb}/Season 01/behind the camera.mkv`);
    expect(unmatched).toMatchObject({ titleId: null, episodeId: null, matchStatus: 'unmatched' });
    expect(unmatched!.parsedInfo).toMatchObject({ kind: 'unknown', reason: 'no_episode', groupKey: bb });

    const office = await fileAt(`${dir}/The Office (US)/Season 1/01 - Pilot.mkv`);
    expect(office).toMatchObject({ titleId: ts[1]!.id, matchStatus: 'matched' });

    const pilot = await fileAt(`${bb}/Season 01/Breaking Bad - S01E01 - Pilot.mkv`);
    const subs = await t.db.select().from(externalSubtitles).where(eq(externalSubtitles.mediaFileId, pilot!.id));
    expect(subs).toEqual([expect.objectContaining({ language: 'en', format: 'srt' })]);
    expect(new Set(metadataJobs())).toEqual(new Set(ts.map((x) => x.id)));
  });

  it('rescans: skips unchanged files, re-probes changed ones, detects renames, missing and reappearing files', async () => {
    const dir = fresh('rescan');
    await placeVideo(`${dir}/Heat (1995)/Heat (1995).mkv`);
    const alienMtime = await placeVideo(`${dir}/Alien (1979)/Alien (1979).mkv`);
    await placeSrt(`${dir}/Alien (1979)/Alien (1979).en.srt`);
    await placeVideo(`${dir}/Old Name (2000).mkv`);
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });

    // Count ffprobe invocations by wrapping the real prober.
    const real = new FfprobeProber(t.config.ffprobePath);
    const probed: string[] = [];
    const prober: Prober = { probe: (f) => (probed.push(f), real.probe(f)) };
    const deps: ScannerDeps = { db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober };

    await runLibraryScan(deps, lib.id);
    expect(probed).toHaveLength(3);
    const before = await filesOf(lib.id);
    const alienTitle = (await titlesOf(lib.id)).find((x) => x.title === 'Alien')!;

    // 1. Nothing changed → nothing probed, nothing updated.
    probed.length = 0;
    t.jobs.enqueued.length = 0;
    expect(await runLibraryScan(deps, lib.id)).toMatchObject({ filesSeen: 3, filesAdded: 0, filesUpdated: 0, filesMissing: 0, titlesAdded: 0 });
    expect(probed).toEqual([]);
    expect(metadataJobs()).toEqual([]);

    // 2. Changed file (different content) → re-probed; renamed file → same row, new path, no probe.
    await placeVideo(`${dir}/Heat (1995)/Heat (1995).mkv`, 'long');
    await rename(`${dir}/Old Name (2000).mkv`, `${dir}/New Name (2000).mkv`);
    let s = await runLibraryScan(deps, lib.id);
    expect(s).toMatchObject({ filesAdded: 0, filesUpdated: 2, filesMissing: 0 });
    expect(probed).toEqual([`${dir}/Heat (1995)/Heat (1995).mkv`]);
    const heat = await fileAt(`${dir}/Heat (1995)/Heat (1995).mkv`);
    expect(heat!.width).toBe(426);
    const renamed = await fileAt(`${dir}/New Name (2000).mkv`);
    expect(renamed!.id).toBe(before.find((f) => f.path.endsWith('Old Name (2000).mkv'))!.id);
    // The loose movie's title follows the file (re-keyed, still unmatched → re-titled and refreshed).
    const renamedTitle = await t.db.query.titles.findFirst({ where: eq(titles.id, renamed!.titleId!) });
    expect(renamedTitle).toMatchObject({ title: 'New Name', folderPath: `${dir}/New Name (2000).mkv` });
    expect(metadataJobs()).toContain(renamedTitle!.id);

    // 3. Vanished file → missing + title hidden; its sidecar row is dropped.
    await rm(`${dir}/Alien (1979)`, { recursive: true });
    s = await runLibraryScan(deps, lib.id);
    expect(s).toMatchObject({ filesSeen: 2, filesMissing: 1 });
    const alienFile = before.find((f) => f.path.endsWith('Alien (1979).mkv'))!;
    expect((await fileAt(alienFile.path))!.isMissing).toBe(true);
    expect((await t.db.query.titles.findFirst({ where: eq(titles.id, alienTitle.id) }))!.isHidden).toBe(true);
    expect(await t.db.select().from(externalSubtitles).where(eq(externalSubtitles.mediaFileId, alienFile.id))).toEqual([]);

    // 4. The same file comes back → restored without re-probe, title visible again.
    probed.length = 0;
    await placeVideo(`${dir}/Alien (1979)/Alien (1979).mkv`, 'mkv', alienMtime);
    s = await runLibraryScan(deps, lib.id);
    expect(s).toMatchObject({ filesAdded: 0, filesUpdated: 1, filesMissing: 0 });
    expect(probed).toEqual([]);
    expect((await fileAt(alienFile.path))!).toMatchObject({ id: alienFile.id, isMissing: false, titleId: alienTitle.id });
    expect((await t.db.query.titles.findFirst({ where: eq(titles.id, alienTitle.id) }))!.isHidden).toBe(false);

    // 5. full scan re-probes everything.
    probed.length = 0;
    s = await runLibraryScan(deps, lib.id, { full: true });
    expect(probed).toHaveLength(3);
    expect(s.filesUpdated).toBe(3);
  });

  it('keeps a title (id, metadata) when its movie folder is renamed', async () => {
    const dir = fresh('rename-folder');
    await placeVideo(`${dir}/Inceptoin (2010)/Inceptoin (2010).mkv`);
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    await t.app.services.library.scanLibrary(lib.id);
    const [title] = await titlesOf(lib.id);
    // Pretend the metadata module matched it already.
    await t.db.update(titles).set({ metadataStatus: 'matched', title: 'Inception', tmdbId: 27205 }).where(eq(titles.id, title!.id));

    await rename(`${dir}/Inceptoin (2010)`, `${dir}/Inception (2010)`);
    await rename(`${dir}/Inception (2010)/Inceptoin (2010).mkv`, `${dir}/Inception (2010)/Inception (2010).mkv`);
    const s = await t.app.services.library.scanLibrary(lib.id);
    expect(s).toMatchObject({ titlesAdded: 0, filesAdded: 0, filesMissing: 0 });
    const after = await titlesOf(lib.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: title!.id, title: 'Inception', tmdbId: 27205, metadataStatus: 'matched', folderPath: `${dir}/Inception (2010)` });
  });

  it('adds new episodes to an existing show and queues a refresh for it', async () => {
    const dir = fresh('new-episodes');
    const show = `${dir}/Severance (2022)`;
    await placeVideo(`${show}/Season 01/Severance - S01E01.mkv`);
    const lib = await insertLibrary(t, { type: 'shows', paths: [dir] });
    await t.app.services.library.scanLibrary(lib.id);
    const [title] = await titlesOf(lib.id);
    await t.db.update(titles).set({ lastMediaAddedAt: new Date('2020-01-01T00:00:00Z') }).where(eq(titles.id, title!.id));
    t.jobs.enqueued.length = 0;

    await placeVideo(`${show}/Season 02/Severance - S02E01.mkv`);
    const s = await t.app.services.library.scanLibrary(lib.id);
    expect(s).toMatchObject({ filesAdded: 1, titlesAdded: 0 });
    expect(metadataJobs()).toEqual([title!.id]);
    const eps = await t.db.select().from(episodes).where(eq(episodes.titleId, title!.id));
    expect(eps.map((e) => `${e.seasonNumber}x${e.episodeNumber}`).sort()).toEqual(['1x1', '2x1']);
    const updated = await t.db.query.titles.findFirst({ where: eq(titles.id, title!.id) });
    expect(updated!.lastMediaAddedAt!.getTime()).toBeGreaterThan(new Date('2020-01-01T00:00:00Z').getTime());
  });

  it('never flags files missing when a library path is unmounted or empty', async () => {
    const dir = fresh('unmounted');
    await placeVideo(`${dir}/Movie (2001)/Movie (2001).mkv`);
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    await t.app.services.library.scanLibrary(lib.id);

    // Share mounted but empty (mount point left behind).
    await rm(`${dir}/Movie (2001)`, { recursive: true });
    let s = await t.app.services.library.scanLibrary(lib.id);
    expect(s).toMatchObject({ filesMissing: 0, errors: 1 });
    expect((await filesOf(lib.id))[0]!.isMissing).toBe(false);

    // Path gone entirely.
    await rm(dir, { recursive: true });
    s = await t.app.services.library.scanLibrary(lib.id);
    expect(s).toMatchObject({ filesSeen: 0, filesMissing: 0, errors: 1 });
    expect((await filesOf(lib.id))[0]!.isMissing).toBe(false);
    const [title] = await titlesOf(lib.id);
    expect(title!.isHidden).toBe(false);
  });

  it('marks files missing once their folder is removed from the library paths', async () => {
    const a = fresh('paths-a');
    const b = fresh('paths-b');
    await placeVideo(`${a}/A (2001).mkv`);
    await placeVideo(`${b}/B (2002).mkv`);
    const lib = await insertLibrary(t, { type: 'movies', paths: [a, b] });
    await t.app.services.library.scanLibrary(lib.id);
    expect(await filesOf(lib.id)).toHaveLength(2);
    await t.db.update(libraries).set({ paths: [a] }).where(eq(libraries.id, lib.id));
    const s = await t.app.services.library.scanLibrary(lib.id);
    expect(s.filesMissing).toBe(1);
    expect((await fileAt(`${b}/B (2002).mkv`))!.isMissing).toBe(true);
  });

  it('follows symlinks inside MEDIA_ROOTS but never outside', async () => {
    const dir = fresh('symlinks');
    const outside = mkdtempSync(path.join(tmpdir(), 'vc-outside-'));
    await placeVideo(`${outside}/Escape (2001)/Escape (2001).mkv`);
    await placeVideo(`${root}/${n}-shared/Linked (2002)/Linked (2002).mkv`);
    await mkdir(dir, { recursive: true });
    await symlink(`${outside}/Escape (2001)`, `${dir}/Escape (2001)`);
    await symlink(`${root}/${n}-shared/Linked (2002)`, `${dir}/Linked (2002)`);
    await symlink(dir, `${dir}/loop`); // cycle
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    const s = await t.app.services.library.scanLibrary(lib.id);
    expect(s.filesSeen).toBe(1);
    expect((await filesOf(lib.id)).map((f) => f.path)).toEqual([`${dir}/Linked (2002)/Linked (2002).mkv`]);
  });

  it('records ffprobe failures and retries them on a full scan', async () => {
    const dir = fresh('probe-fail');
    await placeVideo(`${dir}/Ok (2001)/Ok (2001).mkv`);
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    let fail = true;
    const real = new FfprobeProber(t.config.ffprobePath);
    const prober: Prober = {
      probe: async (f): Promise<ProbeResult> => {
        if (fail) throw new Error('ffprobe timed out');
        return real.probe(f);
      },
    };
    const deps: ScannerDeps = { db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober };
    expect((await runLibraryScan(deps, lib.id)).errors).toBe(1);
    expect((await filesOf(lib.id))[0]).toMatchObject({ probeError: 'ffprobe timed out', matchStatus: 'matched' });
    fail = false;
    await runLibraryScan(deps, lib.id); // unchanged → not retried
    expect((await filesOf(lib.id))[0]!.probeError).toBe('ffprobe timed out');
    await runLibraryScan(deps, lib.id, { full: true });
    expect((await filesOf(lib.id))[0]).toMatchObject({ probeError: null, videoCodec: 'h264' });
  });

  it('counts only playable files as "recently added": an unreadable new file does not, its successful re-probe does', async () => {
    const dir = fresh('probe-recently-added');
    const show = `${dir}/Severance (2022)`;
    await placeVideo(`${show}/Season 01/Severance - S01E01.mkv`);
    const lib = await insertLibrary(t, { type: 'shows', paths: [dir] });
    let failE02 = true;
    const real = new FfprobeProber(t.config.ffprobePath);
    const prober: Prober = {
      probe: async (f): Promise<ProbeResult> => {
        if (failE02 && f.includes('S01E02')) throw new Error('ffprobe: invalid data');
        return real.probe(f);
      },
    };
    const deps: ScannerDeps = { db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober };
    await runLibraryScan(deps, lib.id);
    const [title] = await titlesOf(lib.id);
    const old = new Date('2020-01-01T00:00:00Z');
    await t.db.update(titles).set({ lastMediaAddedAt: old }).where(eq(titles.id, title!.id));
    const addedAt = async () => (await t.db.query.titles.findFirst({ where: eq(titles.id, title!.id) }))!.lastMediaAddedAt!;

    await placeVideo(`${show}/Season 01/Severance - S01E02.mkv`);
    expect(await runLibraryScan(deps, lib.id)).toMatchObject({ filesAdded: 1, errors: 1 });
    expect(await fileAt(`${show}/Season 01/Severance - S01E02.mkv`)).toMatchObject({ probeError: 'ffprobe: invalid data', matchStatus: 'matched' });
    expect(await addedAt()).toEqual(old);

    failE02 = false;
    await runLibraryScan(deps, lib.id, { full: true });
    expect((await fileAt(`${show}/Season 01/Severance - S01E02.mkv`))!.probeError).toBeNull();
    expect((await addedAt()).getTime()).toBeGreaterThan(old.getTime());

    // Re-probing files that were already fine is not "new".
    await t.db.update(titles).set({ lastMediaAddedAt: old }).where(eq(titles.id, title!.id));
    await runLibraryScan(deps, lib.id, { full: true });
    expect(await addedAt()).toEqual(old);
  });

  it('skips zero-byte placeholder files and picks them up once written', async () => {
    const dir = fresh('placeholder');
    const file = `${dir}/Copying (2020)/Copying (2020).mkv`;
    await placeFile(file, '');
    await truncate(file, 0);
    const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
    expect((await t.app.services.library.scanLibrary(lib.id)).filesSeen).toBe(0);
    await placeVideo(file);
    expect((await t.app.services.library.scanLibrary(lib.id)).filesAdded).toBe(1);
  });

  it('leaves files owned by another library alone (legacy overlapping paths) without probing them', async () => {
    const dir = fresh('overlap');
    await placeVideo(`${dir}/sub/Shared (2001)/Shared (2001).mkv`);
    await placeVideo(`${dir}/sub/Own (2002)/Own (2002).mkv`);
    const outer = await insertLibrary(t, { type: 'movies', paths: [dir] });
    await t.app.services.library.scanLibrary(outer.id);
    // Overlap created behind the API's back (it refuses overlapping paths).
    const inner = await insertLibrary(t, { type: 'movies', paths: [`${dir}/sub`] });
    await t.db.update(mediaFiles).set({ isMissing: true }).where(eq(mediaFiles.path, `${dir}/sub/Own (2002)/Own (2002).mkv`));

    const probed: string[] = [];
    const real = new FfprobeProber(t.config.ffprobePath);
    const deps: ScannerDeps = { db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober: { probe: (f) => (probed.push(f), real.probe(f)) } };
    const s = await runLibraryScan(deps, inner.id);
    // The present file stays with `outer` (not probed); the missing one is taken over by `inner`.
    expect(probed).toEqual([`${dir}/sub/Own (2002)/Own (2002).mkv`]);
    expect(s).toMatchObject({ filesSeen: 1, filesAdded: 1 });
    expect((await fileAt(`${dir}/sub/Shared (2001)/Shared (2001).mkv`))!.libraryId).toBe(outer.id);
    expect((await fileAt(`${dir}/sub/Own (2002)/Own (2002).mkv`))).toMatchObject({ libraryId: inner.id, isMissing: false, matchStatus: 'matched' });
  });

  it('throws ScanAbortedError for unknown libraries', async () => {
    await expect(t.app.services.library.scanLibrary('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(ScanAbortedError);
  });

  describe('service', () => {
    it('runs one scan per library at a time and coalesces concurrent requests into one follow-up', async () => {
      const dir = fresh('concurrency');
      await placeVideo(`${dir}/A (2001)/A (2001).mkv`);
      const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
      const p1 = t.app.services.library.scanLibrary(lib.id);
      expect(service().statusOf(lib.id).state).toBe('scanning');
      const p2 = t.app.services.library.scanLibrary(lib.id);
      const p3 = t.app.services.library.scanLibrary(lib.id, { full: true });
      const [s1, s2, s3] = await Promise.all([p1, p2, p3]);
      expect(s1.filesAdded).toBe(1);
      expect(s2).toBe(s3); // the same follow-up scan
      expect(s2.filesAdded).toBe(0);
      expect(s2.filesUpdated).toBe(1); // follow-up was upgraded to a full scan
      expect(service().statusOf(lib.id)).toMatchObject({ state: 'idle', progress: null, lastSummary: s2 });
      expect(t.app.services.library.status().some((x) => x.libraryId === lib.id)).toBe(true);
    });

    it('queues scans through the library.scan job (deduplicated while queued)', async () => {
      const dir = fresh('queue');
      await placeVideo(`${dir}/Q (2001).mkv`);
      const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
      await t.app.services.library.requestScan(lib.id);
      await t.app.services.library.requestScan(lib.id, { full: true });
      const scanJobs = t.jobs.enqueued.filter((j) => j.name === 'library.scan');
      expect(scanJobs).toEqual([{ name: 'library.scan', data: { libraryId: lib.id, full: false } }]);
      expect(service().statusOf(lib.id).state).toBe('queued');

      // A job that never started within 30 minutes is assumed lost: the next request queues a new one.
      const realNow = Date.now();
      const spy = vi.spyOn(Date, 'now').mockReturnValue(realNow + 31 * 60_000);
      await t.app.services.library.requestScan(lib.id);
      spy.mockRestore();
      expect(t.jobs.enqueued.filter((j) => j.name === 'library.scan')).toHaveLength(2);

      await t.jobs.run('library.scan', scanJobs[0]!.data);
      const st = service().statusOf(lib.id);
      expect(st.state).toBe('idle');
      expect(st.lastSummary).toMatchObject({ filesAdded: 1 });

      // A deleted library's queued job finishes quietly and drops its status.
      await t.db.delete(libraries).where(eq(libraries.id, lib.id));
      await expect(t.jobs.run('library.scan', { libraryId: lib.id })).resolves.toBeUndefined();
      expect(t.app.services.library.status().some((s) => s.libraryId === lib.id)).toBe(false);
    });

    it('scheduled scans queue libraries whose interval elapsed', async () => {
      const due = await insertLibrary(t, { type: 'movies', paths: [fresh('due')], scanIntervalMinutes: 60, lastScanStartedAt: new Date(Date.now() - 2 * 3600_000) });
      const never = await insertLibrary(t, { type: 'movies', paths: [fresh('never')], scanIntervalMinutes: 60 });
      await insertLibrary(t, { type: 'movies', paths: [fresh('recent')], scanIntervalMinutes: 60, lastScanStartedAt: new Date() });
      await insertLibrary(t, { type: 'movies', paths: [fresh('manual')], scanIntervalMinutes: 0 });
      await insertLibrary(t, { type: 'movies', paths: [fresh('disabled')], isEnabled: false, scanIntervalMinutes: 15 });
      const queued = await service().runScheduledScans();
      expect(new Set(queued)).toEqual(new Set([due.id, never.id]));
      expect(t.jobs.scheduled).toContainEqual({ name: 'library.scheduled-scans', cron: '*/15 * * * *', data: undefined });
      await t.jobs.run('library.scheduled-scans', {});
      const scanJobs = t.jobs.enqueued.filter((j) => j.name === 'library.scan');
      expect(new Set(scanJobs.map((j) => (j.data as { libraryId: string }).libraryId))).toEqual(new Set([due.id, never.id]));
    });

    /** A prober whose calls block until released (deterministic mid-scan interleavings). */
    function gatedProber() {
      const real = new FfprobeProber(t.config.ffprobePath);
      const calls: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let firstCall!: () => void;
      const started = new Promise<void>((r) => (firstCall = r));
      const prober: Prober = {
        probe: async (f) => {
          calls.push(f);
          firstCall();
          await gate;
          return real.probe(f);
        },
      };
      return { prober, calls, release, started };
    }

    it('stops probing within the current files when aborted (not after the whole batch)', async () => {
      const { LibraryServiceImpl } = await import('./service');
      const dir = fresh('abort-fast');
      for (let i = 0; i < 12; i++) await placeVideo(`${dir}/F${i} (20${10 + i}).mkv`);
      const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
      const g = gatedProber();
      const svc = new LibraryServiceImpl({ db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober: g.prober });
      const scan = svc.scanLibrary(lib.id);
      await g.started;
      const closed = svc.close();
      g.release();
      await expect(scan).rejects.toBeInstanceOf(ScanAbortedError);
      await closed;
      expect(g.calls.length).toBeLessThanOrEqual(3); // only the in-flight probes (concurrency 3), not all 12
      // What was probed before the abort is kept (progress survives an interrupted first scan).
      expect((await filesOf(lib.id)).length).toBe(g.calls.length);
      await expect(svc.scanLibrary(lib.id)).rejects.toBeInstanceOf(ScanAbortedError); // closed: no new scans
    });

    it('reports a library deleted in the middle of a write as an aborted scan, not a failure', async () => {
      const { LibraryServiceImpl } = await import('./service');
      const dir = fresh('abort-delete');
      await placeVideo(`${dir}/Doomed (2001).mkv`);
      const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
      const g = gatedProber();
      const svc = new LibraryServiceImpl({ db: t.db, config: t.config, jobs: t.jobs, log: t.app.log, prober: g.prober });
      const scan = svc.scanLibrary(lib.id);
      await g.started;
      // DELETE /admin/libraries/:id: forget + cascade delete while ffprobe is running → the insert hits the FK.
      svc.forget(lib.id);
      await t.db.delete(libraries).where(eq(libraries.id, lib.id));
      g.release();
      await expect(scan).rejects.toBeInstanceOf(ScanAbortedError);
      await svc.close();
    });

    it('app.close() aborts a running scan before the job queue and database go away (preClose)', async () => {
      const ctx = await createTestContext();
      try {
        const dir = path.join(ctx.config.mediaRoots[0]!, 'closing');
        for (let i = 0; i < 30; i++) await placeVideo(`${dir}/C${i} (19${50 + i}).mkv`);
        const lib = await insertLibrary(ctx, { type: 'movies', paths: [dir] });
        // Through the `library.scan` job, like production: the queue's stop() (root onClose) waits for running
        // jobs, so only a scan aborted *before* it (preClose) lets the app close without finishing the scan.
        ctx.jobs.autoRun = true;
        await ctx.app.services.library.requestScan(lib.id);
        const svc = ctx.app.services.library as LibraryServiceImpl;
        await vi.waitFor(() => expect(svc.statusOf(lib.id).progress).not.toBeNull(), { timeout: 10_000, interval: 5 });
        await ctx.app.close();
        expect(svc.statusOf(lib.id)).toMatchObject({ state: 'idle', lastSummary: null });
        const files = await ctx.db.select().from(mediaFiles).where(eq(mediaFiles.libraryId, lib.id));
        expect(files.length).toBeLessThan(30);
      } finally {
        await ctx.close().catch(() => undefined);
      }
    });

    it('aborts a running scan when its library is forgotten (deleted)', async () => {
      const dir = fresh('abort');
      for (let i = 0; i < 4; i++) await placeVideo(`${dir}/M${i} (200${i}).mkv`);
      const lib = await insertLibrary(t, { type: 'movies', paths: [dir] });
      const p = t.app.services.library.scanLibrary(lib.id);
      service().forget(lib.id);
      await expect(p).rejects.toBeInstanceOf(ScanAbortedError);
      expect(await t.db.select().from(titles).where(and(eq(titles.libraryId, lib.id)))).toEqual([]);
    });
  });
});
