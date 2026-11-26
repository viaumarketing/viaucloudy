import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { collectionItems, collections, genres, people, titleCredits, titleGenres, titles } from '../../db/schema';
import { createLibrary, createTitle, fixture, metadataOf, useFakeProviders } from './test-support';


describe('metadata: TMDB movies', () => {
  let t: TestContext;
  const tmdbKey = (path: string) => metadataOf(t).images.keyFor({ source: 'tmdb', id: path });

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const getTitle = async (id: string) => (await t.db.query.titles.findFirst({ where: eq(titles.id, id) }))!;

  it('identifies a file-name title by search, applies details, genres, credits, certification and artwork', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });

    await t.app.services.metadata.refreshTitle(movie.id);
    const row = await getTitle(movie.id);
    expect(row).toMatchObject({
      title: 'Big Buck Bunny',
      sortTitle: 'Big Buck Bunny',
      originalTitle: 'Big Buck Bunny',
      tagline: 'The story of a giant rabbit with a heart bigger than himself.',
      year: 2008,
      releaseDate: '2008-05-30',
      status: 'Released',
      runtimeMinutes: 10,
      originalLanguage: 'en',
      countries: ['NL'],
      studios: ['Blender Foundation', 'Blender Institute'],
      tmdbId: 10378,
      imdbId: 'tt1254207',
      voteCount: 1104,
      contentRating: 'PG',
      maturityLevel: 7,
      trailerYoutubeKey: 'YE7VzlLtp-4',
      metadataStatus: 'matched',
      metadataProvider: 'tmdb',
      posterKey: tmdbKey('/i9jJzvoXET4D9pOkoEwncSdNNER.jpg'),
      backdropKey: tmdbKey('/pZmSnI1xd6r7Gmr6ifMVyrQ1t4e.jpg'),
      thumbKey: tmdbKey('/aF0SeTnDrc9Ml8GhxBsTN4M5ED4.jpg'),
      logoKey: tmdbKey('/gGl0QjZ2jIyBnGfXyD1qSsQ1x5N.png'),
    });
    expect(row.overview).toMatch(/Big Buck Bunny/);
    expect(row.popularity).toBeCloseTo(12.318);
    expect(row.voteAverage).toBeCloseTo(6.4);
    expect(row.metadataUpdatedAt).toBeInstanceOf(Date);

    // Search used the parsed title + year, details were fetched with every append in one request.
    const search = fake.callsTo(/\/3\/search\/movie/)[0]!;
    expect(search.url.searchParams.get('query')).toBe('Big Buck Bunny');
    expect(search.url.searchParams.get('year')).toBe('2008');
    expect(fake.callsTo(/\/3\/movie\/10378/)).toHaveLength(1);

    const genreRows = await t.db
      .select({ slug: genres.slug, name: genres.name, tmdbId: genres.tmdbId })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(eq(titleGenres.titleId, movie.id))
      .orderBy(asc(titleGenres.sortOrder));
    expect(genreRows).toEqual([
      { slug: 'animation', name: 'Animation', tmdbId: 16 },
      { slug: 'comedy', name: 'Comedy', tmdbId: 35 },
      { slug: 'family', name: 'Family', tmdbId: 10751 },
    ]);

    const credits = await t.db
      .select({ role: titleCredits.role, character: titleCredits.character, name: people.name, tmdbId: people.tmdbId, profileKey: people.profileKey })
      .from(titleCredits)
      .innerJoin(people, eq(people.id, titleCredits.personId))
      .where(eq(titleCredits.titleId, movie.id))
      .orderBy(asc(titleCredits.sortOrder));
    expect(credits.map((c) => `${c.role}:${c.name}`)).toEqual([
      'cast:Sacha Goedegebure',
      'cast:Jan Morgenstern',
      'director:Sacha Goedegebure',
      'writer:Sacha Goedegebure',
    ]);
    expect(credits[0]).toMatchObject({ character: 'Big Buck Bunny (voice)', tmdbId: 1309848, profileKey: tmdbKey('/gc5nMnHTiZ8nL9U2DmN4aCw0mXa.jpg') });
    expect(credits[1]!.profileKey).toBeNull();
    // One person row per TMDB person even with several credits.
    expect(await t.db.select().from(people)).toHaveLength(2);

    const [collection] = await t.db.select().from(collections);
    expect(collection).toMatchObject({ kind: 'tmdb', tmdbCollectionId: 1309867, name: 'Blender Open Movie Collection', description: expect.stringMatching(/Blender/) });
    expect(collection!.posterKey).toBe(tmdbKey('/3uKaF6P9dCkqGQnAh2uGWbtz0r2.jpg'));
    expect(await t.db.select().from(collectionItems)).toEqual([{ collectionId: collection!.id, titleId: movie.id, sortOrder: 1 }]);

    // Artwork landed in the sharded image cache.
    const poster = await metadataOf(t).images.findOriginal(row.posterKey!);
    expect(poster?.file).toContain(`${t.config.configDir}/images/${row.posterKey!.slice(5, 7)}/${row.posterKey}.jpg`);
    expect(existsSync(poster!.file)).toBe(true);
    const logo = await metadataOf(t).images.findOriginal(row.logoKey!);
    expect(logo?.ext).toBe('png');
  });

  it('serves the downloaded poster resized through GET /images/:key', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.app.services.metadata.refreshTitle(movie.id);
    const { posterKey } = await getTitle(movie.id);

    const res = await t.app.inject({ method: 'GET', url: `/api/v1/images/${posterKey}?w=300&format=webp` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const meta = await sharp(res.rawPayload).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 342, height: 513 });
  });

  it('uses the library country for the certification (GB → U → all ages)', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t, { country: 'GB' });
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.app.services.metadata.refreshTitle(movie.id);
    expect(await getTitle(movie.id)).toMatchObject({ contentRating: 'U', maturityLevel: 0 });
  });

  it('works with a v4 read-access token', async () => {
    const fake = await useFakeProviders(t, { tmdb: 'v4' });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.app.services.metadata.refreshTitle(movie.id);
    expect((await getTitle(movie.id)).metadataStatus).toBe('matched');
    expect(fake.calls.filter((c) => c.url.host === 'api.themoviedb.org').every((c) => c.headers.get('authorization')?.startsWith('Bearer eyJ'))).toBe(true);
  });

  it('falls back to a year-less search when the file-name year is wrong', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2009 });
    await t.app.services.metadata.refreshTitle(movie.id);
    expect(await getTitle(movie.id)).toMatchObject({ tmdbId: 10378, year: 2008, metadataStatus: 'matched' });
    expect(fake.callsTo(/\/3\/search\/movie/).map((c) => c.url.searchParams.get('year'))).toEqual(['2009', null]);
  });

  it('uses ids from file-name tags instead of searching ({tmdb-…} and [imdbid-…])', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const byTmdb = await createTitle(t, { libraryId: lib.id, title: 'Some Other Name', tmdbId: 10378 });
    const byImdb = await createTitle(t, { libraryId: lib.id, title: 'bbb', imdbId: 'tt1254207' });
    await t.app.services.metadata.refreshTitle(byTmdb.id);
    await t.app.services.metadata.refreshTitle(byImdb.id);
    expect(await getTitle(byTmdb.id)).toMatchObject({ title: 'Big Buck Bunny', tmdbId: 10378, metadataStatus: 'matched' });
    expect(await getTitle(byImdb.id)).toMatchObject({ title: 'Big Buck Bunny', tmdbId: 10378, metadataStatus: 'matched' });
    expect(fake.callsTo(/\/3\/search/)).toHaveLength(0);
    expect(fake.callsTo(/\/3\/find\/tt1254207/)[0]!.url.searchParams.get('external_source')).toBe('imdb_id');
  });

  it('marks titles unmatched without API keys, keeping the file-name title and year', async () => {
    const fake = await useFakeProviders(t, {});
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await expect(t.app.services.metadata.refreshTitle(movie.id)).resolves.toBeUndefined();
    expect(await getTitle(movie.id)).toMatchObject({ title: 'Big Buck Bunny', year: 2008, metadataStatus: 'unmatched', tmdbId: null });
    expect(fake.calls).toHaveLength(0);
    expect(await t.app.services.metadata.status()).toEqual({ tmdb: false, tvdb: false });
  });

  it('marks titles unmatched when no candidate is confident enough', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Bunny Holiday Footage', year: 2003 });
    await t.app.services.metadata.refreshTitle(movie.id);
    expect(await getTitle(movie.id)).toMatchObject({ title: 'Bunny Holiday Footage', metadataStatus: 'unmatched', tmdbId: null });
  });

  it('marks a failed refresh without throwing (provider outage) and keeps a previous match', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    fake.intercept(/api\.themoviedb\.org/, () => new Response('{}', { status: 503 }));
    const lib = await createLibrary(t);
    const fresh = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await expect(t.app.services.metadata.refreshTitle(fresh.id)).resolves.toBeUndefined();
    expect((await getTitle(fresh.id)).metadataStatus).toBe('failed');

    const matched = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', tmdbId: 10378, metadataStatus: 'matched' });
    await t.app.services.metadata.refreshTitle(matched.id);
    expect((await getTitle(matched.id)).metadataStatus).toBe('matched');
  });

  it('marks an unknown stored id unmatched', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Ghost', tmdbId: 999999 });
    await t.app.services.metadata.refreshTitle(movie.id);
    expect((await getTitle(movie.id)).metadataStatus).toBe('unmatched');
  });

  it('keeps artwork when a download fails and still applies everything else', async () => {
    await rm(metadataOf(t).images.originalsDir, { recursive: true, force: true }); // nothing cached yet
    const fake = await useFakeProviders(t, { tmdb: true });
    fake.intercept(/image\.tmdb\.org.*i9jJzvoXET4D9pOkoEwncSdNNER/, () => new Response('gone', { status: 404 }));
    fake.intercept(/image\.tmdb\.org.*gGl0QjZ2jIyBnGfXyD1qSsQ1x5N/, () => new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'image/png' } }));
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.app.services.metadata.refreshTitle(movie.id);
    const row = await getTitle(movie.id);
    expect(row).toMatchObject({ metadataStatus: 'matched', posterKey: null, logoKey: null, backdropKey: tmdbKey('/pZmSnI1xd6r7Gmr6ifMVyrQ1t4e.jpg') });
  });

  it('re-refreshing is idempotent and de-duplicates downloads', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.app.services.metadata.refreshTitle(movie.id);
    const imageCalls = fake.callsTo(/image\.tmdb\.org/).length;
    await t.app.services.metadata.refreshTitle(movie.id);
    expect(fake.callsTo(/image\.tmdb\.org/)).toHaveLength(imageCalls); // files already cached
    expect(fake.callsTo(/\/3\/search/)).toHaveLength(1); // stored id → no second search
    expect(await t.db.select().from(titleGenres)).toHaveLength(3);
    expect(await t.db.select().from(titleCredits)).toHaveLength(4);
    expect(await t.db.select().from(collectionItems)).toHaveLength(1);
  });

  describe('locked titles', () => {
    it('never re-identifies and never overwrites edited fields unless forced', async () => {
      const fake = await useFakeProviders(t, { tmdb: true });
      const lib = await createLibrary(t);
      const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
      await t.app.services.metadata.refreshTitle(movie.id);
      // Admin edits + locks the title.
      await t.db
        .update(titles)
        .set({ title: 'BBB (Director’s Cut)', overview: 'Edited by the admin', contentRating: 'R', maturityLevel: 18, posterKey: null, isLocked: true })
        .where(eq(titles.id, movie.id));

      await t.app.services.metadata.refreshTitle(movie.id);
      const locked = await getTitle(movie.id);
      expect(locked).toMatchObject({ title: 'BBB (Director’s Cut)', overview: 'Edited by the admin', contentRating: 'R', maturityLevel: 18 });
      expect(locked.posterKey).toBe(tmdbKey('/i9jJzvoXET4D9pOkoEwncSdNNER.jpg')); // empty field filled

      await t.app.services.metadata.refreshTitle(movie.id, { force: true });
      expect(await getTitle(movie.id)).toMatchObject({ title: 'Big Buck Bunny', contentRating: 'PG', maturityLevel: 7, isLocked: true });
      expect(fake.callsTo(/\/3\/search/)).toHaveLength(1);
    });

    it('skips a locked title without ids instead of searching (it is listed as unmatched)', async () => {
      const fake = await useFakeProviders(t, { tmdb: true });
      const lib = await createLibrary(t);
      const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008, overview: 'Admin text', isLocked: true });
      await expect(metadataOf(t).refreshTitleWithOutcome(movie.id, { force: true })).resolves.toBe('skipped');
      expect(await getTitle(movie.id)).toMatchObject({ metadataStatus: 'unmatched', tmdbId: null, overview: 'Admin text', isLocked: true });
      expect(fake.callsTo(/\/3\/search/)).toHaveLength(0);
    });

    it('an admin edit (which locks the title) made while a refresh is fetching wins over the refresh', async () => {
      const fake = await useFakeProviders(t, { tmdb: true });
      const lib = await createLibrary(t);
      const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008, tmdbId: 10378 });
      // The dashboard edit lands between the refresh loading the row and writing the result.
      fake.intercept(
        (c) => c.url.pathname === '/3/movie/10378',
        async () => {
          await t.db.update(titles).set({ overview: 'Edited during refresh', contentRating: 'R', maturityLevel: 18, isLocked: true }).where(eq(titles.id, movie.id));
          return new Response(JSON.stringify(fixture('tmdb/movie-10378.json')), { status: 200, headers: { 'content-type': 'application/json' } });
        },
        1,
      );
      await t.app.services.metadata.refreshTitle(movie.id);
      const row = await getTitle(movie.id);
      expect(row).toMatchObject({ overview: 'Edited during refresh', contentRating: 'R', maturityLevel: 18, isLocked: true, metadataStatus: 'matched' });
      expect(row.tagline).toBe('The story of a giant rabbit with a heart bigger than himself.'); // empty fields still filled
    });

    it('a title deleted while its refresh is fetching is reported missing, not failed', async () => {
      const fake = await useFakeProviders(t, { tmdb: true });
      const lib = await createLibrary(t);
      const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008, tmdbId: 10378 });
      fake.intercept(
        (c) => c.url.pathname === '/3/movie/10378',
        async () => {
          await t.db.delete(titles).where(eq(titles.id, movie.id));
          return new Response(JSON.stringify(fixture('tmdb/movie-10378.json')), { status: 200, headers: { 'content-type': 'application/json' } });
        },
        1,
      );
      await expect(metadataOf(t).refreshTitleWithOutcome(movie.id)).resolves.toBe('missing');
      expect(await t.db.select().from(titleGenres)).toHaveLength(0);
    });
  });

  it('runs refreshes through the metadata.refresh-title job', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t);
    const movie = await createTitle(t, { libraryId: lib.id, title: 'Big Buck Bunny', year: 2008 });
    await t.jobs.run('metadata.refresh-title', { titleId: movie.id });
    expect((await getTitle(movie.id)).metadataStatus).toBe('matched');
    // Unknown titles and malformed payloads are ignored (retrying would not help).
    await expect(t.jobs.run('metadata.refresh-title', { titleId: '00000000-0000-4000-8000-000000000000' })).resolves.toBeUndefined();
    await expect(t.jobs.run('metadata.refresh-title', { titleId: 'not-a-uuid' })).resolves.toBeUndefined();
    await expect(t.jobs.run('metadata.refresh-title', null)).resolves.toBeUndefined();
  });

  it('runs at most two refresh jobs at a time, even on the in-process queue', async () => {
    const fake = await useFakeProviders(t, { tmdb: true });
    let active = 0;
    let peak = 0;
    fake.intercept(
      (c) => c.url.pathname === '/3/movie/10378',
      async () => {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, 25));
        active--;
        return new Response(JSON.stringify(fixture('tmdb/movie-10378.json')), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    );
    const lib = await createLibrary(t);
    for (let i = 0; i < 6; i++) await createTitle(t, { libraryId: lib.id, title: `Big Buck Bunny ${i}`, tmdbId: 10378 });
    t.jobs.autoRun = true;
    expect(await metadataOf(t).refreshAll()).toBe(6);
    await t.jobs.drain();
    expect(fake.callsTo(/\/3\/movie\/10378/)).toHaveLength(6);
    expect(peak).toBe(2);
    expect((await t.db.select().from(titles)).every((r) => r.metadataStatus === 'matched')).toBe(true);
  });
});
