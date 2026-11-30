import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminEpisode, AdminTitleDetail, AdminTitlePage } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, collectionItems, collections, genres, titleGenres, titles } from '../../db/schema';
import { requester, seedFile, seedLibrary, seedMovie, seedShow } from './test-support';

describe('admin titles & episodes', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let admin: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.createUser({ role: 'admin', plan: null });
  });

  const list = async (qs = '') => (await req('GET', `/admin/titles${qs ? `?${qs}` : ''}`, admin.token)).json<AdminTitlePage>();

  describe('GET /admin/titles', () => {
    it('lists titles A→Z with library, metadata status and file counts; filters combine', async () => {
      const movies = await seedLibrary(t, 'movies', { name: 'Films' });
      const shows = await seedLibrary(t, 'shows', { name: 'Series' });
      await seedMovie(t, movies, { title: 'The Matrix', sortTitle: 'Matrix', year: 1999, tmdbId: 603, imdbId: 'tt0133093' }, [
        {},
        { isMissing: true },
      ]);
      await seedMovie(t, movies, { title: 'Alien', metadataStatus: 'unmatched' }, [{}]);
      await seedMovie(t, movies, { title: 'Zodiac', isHidden: true, isLocked: true }, []);
      await seedShow(t, shows, { title: 'Brooklyn Nine-Nine', originalTitle: 'B99', metadataStatus: 'failed', tvdbId: 269586 }, {
        seasons: [2, 1],
        withoutFile: ['2x1'],
      });

      const all = await list();
      expect(all.items.map((i) => i.title)).toEqual(['Alien', 'Brooklyn Nine-Nine', 'The Matrix', 'Zodiac']);
      const matrix = all.items.find((i) => i.title === 'The Matrix')!;
      expect(matrix).toMatchObject({ libraryName: 'Films', type: 'movie', year: 1999, fileCount: 1, missingFileCount: 1, seasonCount: 0, episodeCount: 0 });
      const b99 = all.items.find((i) => i.type === 'show')!;
      expect(b99).toMatchObject({ libraryName: 'Series', fileCount: 2, missingFileCount: 0, seasonCount: 2, episodeCount: 3, metadataStatus: 'failed' });

      const titlesOf = (p: AdminTitlePage) => p.items.map((i) => i.title);
      expect(titlesOf(await list('type=show'))).toEqual(['Brooklyn Nine-Nine']);
      expect(titlesOf(await list('q=matr'))).toEqual(['The Matrix']);
      expect(titlesOf(await list('q=b99'))).toEqual(['Brooklyn Nine-Nine']); // original title
      expect(titlesOf(await list('q=603'))).toEqual(['The Matrix']); // TMDB id
      expect(titlesOf(await list('q=269586'))).toEqual(['Brooklyn Nine-Nine']); // TVDB id
      expect(titlesOf(await list('q=TT0133093'))).toEqual(['The Matrix']); // IMDb id
      expect(titlesOf(await list('status=unmatched'))).toEqual(['Alien']);
      expect(titlesOf(await list('status=locked'))).toEqual(['Zodiac']);
      expect(titlesOf(await list('hidden=true'))).toEqual(['Zodiac']);
      expect(titlesOf(await list(`hidden=false&libraryId=${movies.id}`))).toEqual(['Alien', 'The Matrix']);
      expect(titlesOf(await list('sort=added&limit=1'))).toEqual(['Brooklyn Nine-Nine']);
      expect((await req('GET', '/admin/titles?status=weird', admin.token)).statusCode).toBe(400);
    });

    it('paginates each sort order with cursors bound to that order', async () => {
      const lib = await seedLibrary(t);
      for (const name of ['delta', 'Alpha', 'charlie', 'Bravo', 'echo']) await seedMovie(t, lib, { title: name, sortTitle: name });
      const collect = async (sort: string) => {
        const out: string[] = [];
        let cursor: string | null = null;
        do {
          const qs: string = `sort=${sort}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
          const page: AdminTitlePage = await list(qs);
          out.push(...page.items.map((i) => i.title));
          cursor = page.nextCursor;
        } while (cursor);
        return out;
      };
      expect(await collect('title')).toEqual(['Alpha', 'Bravo', 'charlie', 'delta', 'echo']);
      expect(await collect('added')).toEqual(['echo', 'Bravo', 'charlie', 'Alpha', 'delta']);

      // Cursors carry the sort title: long non-ASCII titles still page (base64 of UTF-8 is ~4 chars per CJK char).
      const longTitle = `A ${'映画'.repeat(150)}`;
      await seedMovie(t, lib, { title: longTitle, sortTitle: longTitle });
      const cjkFirst = await list('sort=title&limit=1');
      expect(cjkFirst.items[0]!.title).toBe(longTitle);
      expect(cjkFirst.nextCursor!.length).toBeGreaterThan(1000);
      const cjkNext = await req('GET', `/admin/titles?sort=title&limit=1&cursor=${encodeURIComponent(cjkFirst.nextCursor!)}`, admin.token);
      expect(cjkNext.statusCode).toBe(200);
      expect(cjkNext.json<AdminTitlePage>().items.map((i) => i.title)).toEqual(['Alpha']);

      const firstPage = await list('sort=title&limit=2');
      const foreign = await req('GET', `/admin/titles?sort=added&cursor=${encodeURIComponent(firstPage.nextCursor!)}`, admin.token);
      expect(foreign.statusCode).toBe(400);
    });
  });

  describe('GET /admin/titles/:id', () => {
    it('returns the full row with genres, collections, seasons/episodes (markers) and media files', async () => {
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, lib, { title: 'Severance', tmdbId: 95396, contentRating: 'TV-MA' }, { seasons: [2, 1], withoutFile: ['1x2'] });
      await t.db.update(titles).set({ countries: ['US'], studios: ['Northwind Pictures'] }).where(eq(titles.id, show.title.id));
      const [g] = await t.db.insert(genres).values({ name: 'Drama', slug: 'drama' }).returning();
      await t.db.insert(titleGenres).values({ titleId: show.title.id, genreId: g!.id });
      const [c] = await t.db.insert(collections).values({ name: 'Office horror', slug: 'office-horror' }).returning();
      await t.db.insert(collectionItems).values({ collectionId: c!.id, titleId: show.title.id });
      await seedFile(t, lib, { titleId: show.title.id, episodeId: show.episodes[0]!.id, durationMs: 700_000, isMissing: true });

      const res = await req('GET', `/admin/titles/${show.title.id}`, admin.token);
      expect(res.statusCode).toBe(200);
      const d = res.json<AdminTitleDetail>();
      expect(d).toMatchObject({
        title: 'Severance',
        tmdbId: 95396,
        contentRating: 'TV-MA',
        countries: ['US'],
        studios: ['Northwind Pictures'],
        genres: ['Drama'],
        collections: [{ id: c!.id, name: 'Office horror' }],
        fileCount: 2,
        missingFileCount: 1,
        seasonCount: 2,
        episodeCount: 3,
      });
      expect(d.seasons.map((s) => [s.seasonNumber, s.episodeCount, s.availableEpisodeCount])).toEqual([
        [1, 2, 1],
        [2, 1, 1],
      ]);
      const e1 = d.seasons[0]!.episodes[0]!;
      // Missing files are ignored for the duration / file count.
      expect(e1).toMatchObject({ episodeNumber: 1, fileCount: 1, durationMs: 600_000, introStartMs: null });
      expect(d.seasons[0]!.episodes[1]).toMatchObject({ episodeNumber: 2, fileCount: 0, durationMs: null });
      expect(d.mediaFiles).toHaveLength(3);
      expect(d.mediaFiles.map((f) => [f.seasonNumber, f.episodeNumber])).toEqual([
        [1, 1],
        [1, 1],
        [2, 1],
      ]);

      // A file the scanner attached to the show but not to an episode is listed first; other titles' files never.
      await seedFile(t, lib, { titleId: show.title.id, episodeId: null, path: '/media/shows/Severance/extras.mkv' });
      const other = await seedShow(t, lib, { title: 'Other' }, { seasons: [1] });
      const withLoose = (await req('GET', `/admin/titles/${show.title.id}`, admin.token)).json<AdminTitleDetail>();
      expect(withLoose.mediaFiles.map((f) => [f.path.endsWith('extras.mkv'), f.seasonNumber])).toEqual([
        [true, null],
        [false, 1],
        [false, 1],
        [false, 2],
      ]);
      expect(withLoose.mediaFiles.some((f) => f.id === other.files[0]!.id)).toBe(false);
      expect(withLoose).toMatchObject({ fileCount: 3, missingFileCount: 1 });
    });

    it('404s for unknown titles', async () => {
      expect((await req('GET', '/admin/titles/00000000-0000-4000-8000-000000000000', admin.token)).statusCode).toBe(404);
    });
  });

  describe('PATCH /admin/titles/:id', () => {
    it('edits lock the title, recompute maturity from the rating and keep sort titles in sync', async () => {
      const lib = await seedLibrary(t);
      const { title } = await seedMovie(t, lib, { title: 'Untitled', contentRating: 'G', maturityLevel: 0 });

      const res = await req('PATCH', `/admin/titles/${title.id}`, admin.token, {
        title: 'The Grand Budapest Hotel',
        overview: '  A concierge and his lobby boy.  ',
        year: 2014,
        contentRating: 'R',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json<AdminTitleDetail>()).toMatchObject({
        title: 'The Grand Budapest Hotel',
        sortTitle: 'Grand Budapest Hotel',
        overview: 'A concierge and his lobby boy.',
        year: 2014,
        contentRating: 'R',
        maturityLevel: 18,
        isLocked: true,
      });

      // An explicit maturity level wins over the certification.
      const explicit = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { contentRating: 'PG-13', maturityLevel: 16 });
      expect(explicit.json<AdminTitleDetail>()).toMatchObject({ contentRating: 'PG-13', maturityLevel: 16 });
      // Clearing the rating → unrated (18).
      const unrated = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { contentRating: '' });
      expect(unrated.json<AdminTitleDetail>()).toMatchObject({ contentRating: null, maturityLevel: 18 });
      const kids = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { contentRating: 'TV-Y7' });
      expect(kids.json<AdminTitleDetail>().maturityLevel).toBe(7);

      // isLocked:false opts out of locking; hiding alone does not lock.
      const unlocked = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { overview: null, isLocked: false });
      expect(unlocked.json<AdminTitleDetail>()).toMatchObject({ overview: null, isLocked: false });
      const hidden = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { isHidden: true });
      expect(hidden.json<AdminTitleDetail>()).toMatchObject({ isHidden: true, isLocked: false });

      const audits = await t.db.select().from(auditLog).where(eq(auditLog.targetId, title.id));
      expect(audits.every((a) => a.action === 'admin.title.update')).toBe(true);
      expect(audits).toHaveLength(6);
    });

    it('replaces genres by name, reusing existing genres by slug', async () => {
      const lib = await seedLibrary(t);
      const { title } = await seedMovie(t, lib);
      const [scifi] = await t.db.insert(genres).values({ name: 'Science Fiction', slug: 'science-fiction', tmdbId: 878 }).returning();

      const res = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { genres: ['science fiction', 'Drama', 'drama', 'アニメ'] });
      expect(res.json<AdminTitleDetail>().genres).toEqual(['Science Fiction', 'Drama', 'アニメ']);
      const rows = await t.db.select().from(genres).orderBy(genres.name);
      expect(rows).toHaveLength(3);
      expect(rows.find((r) => r.slug === 'science-fiction')!.id).toBe(scifi!.id);
      expect(rows.find((r) => r.name === 'アニメ')!.slug).toMatch(/^genre-[0-9a-f]{12}$/);

      const cleared = await req('PATCH', `/admin/titles/${title.id}`, admin.token, { genres: [] });
      expect(cleared.json<AdminTitleDetail>()).toMatchObject({ genres: [], isLocked: true });
    });

    it('validates the body and 404s for unknown titles', async () => {
      const lib = await seedLibrary(t);
      const { title } = await seedMovie(t, lib);
      for (const body of [{ title: '' }, { maturityLevel: 12 }, { year: 1500 }, { genres: [''] }, { isHidden: 'no' }]) {
        expect((await req('PATCH', `/admin/titles/${title.id}`, admin.token, body)).statusCode).toBe(400);
      }
      expect((await req('PATCH', '/admin/titles/00000000-0000-4000-8000-000000000000', admin.token, { title: 'X' })).statusCode).toBe(404);
    });
  });

  describe('PATCH /admin/episodes/:id', () => {
    it('sets and clears skip-intro / credits markers within the episode duration', async () => {
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, lib, {}, { seasons: [1], durationMs: 1_200_000 });
      const ep = show.episodes[0]!;
      const patch = (body: unknown) => req('PATCH', `/admin/episodes/${ep.id}`, admin.token, body);

      const ok = await patch({ introStartMs: 5_000, introEndMs: 65_000, creditsStartMs: 1_150_000 });
      expect(ok.statusCode).toBe(200);
      expect(ok.json<AdminEpisode>()).toMatchObject({ introStartMs: 5_000, introEndMs: 65_000, creditsStartMs: 1_150_000, durationMs: 1_200_000, fileCount: 1 });

      const bad: Array<[unknown, string]> = [
        [{ introStartMs: 70_000 }, 'before'], // start ≥ end (merged with stored end)
        [{ introEndMs: null }, 'together'],
        [{ introStartMs: 1_000, introEndMs: 1_160_000 }, 'credits'],
        [{ creditsStartMs: 1_300_000 }, 'past the end'],
        [{ introStartMs: 0, introEndMs: 1_250_000, creditsStartMs: null }, 'past the end'],
        [{ introStartMs: -1 }, ''],
      ];
      for (const [body, message] of bad) {
        const res = await patch(body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        expect(res.json().error.message).toContain(message);
      }

      const cleared = await patch({ introStartMs: null, introEndMs: null, creditsStartMs: null });
      expect(cleared.json<AdminEpisode>()).toMatchObject({ introStartMs: null, introEndMs: null, creditsStartMs: null });
      // Marker edits do not lock the show.
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, show.title.id) }))!.isLocked).toBe(false);
    });

    it('accepts any markers when the duration is unknown; text edits lock the show', async () => {
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, lib, {}, { seasons: [1], withoutFile: ['1x1'] });
      const ep = show.episodes[0]!;
      const res = await req('PATCH', `/admin/episodes/${ep.id}`, admin.token, {
        name: 'Pilot',
        overview: 'It begins.',
        introStartMs: 0,
        introEndMs: 90_000_000,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json<AdminEpisode>()).toMatchObject({ name: 'Pilot', overview: 'It begins.', durationMs: null, fileCount: 0 });
      expect((await t.db.query.titles.findFirst({ where: eq(titles.id, show.title.id) }))!.isLocked).toBe(true);
      expect((await req('PATCH', '/admin/episodes/00000000-0000-4000-8000-000000000000', admin.token, { name: 'X' })).statusCode).toBe(404);
    });
  });
});
