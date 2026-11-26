import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { episodes, genres, mediaFiles, people, seasons, titleCredits, titleGenres, titles, watchProgress } from '../../db/schema';
import type { InlineJobQueue } from '../../services/jobs';
import { METADATA_JOBS } from './service';
import { createLibrary, createTitle, fixture, metadataOf, useFakeProviders } from './test-support';


describe('metadata: shows', () => {
  let t: TestContext;
  const tmdbKey = (path: string) => metadataOf(t).images.keyFor({ source: 'tmdb', id: path });
  const tvdbKey = (url: string) => metadataOf(t).images.keyFor({ source: 'tvdb', id: url });

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    (t.jobs as InlineJobQueue).autoRun = true;
  });

  const getTitle = async (id: string) => (await t.db.query.titles.findFirst({ where: eq(titles.id, id) }))!;
  const listEpisodes = (titleId: string) =>
    t.db.select().from(episodes).where(eq(episodes.titleId, titleId)).orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber));
  const listSeasons = (titleId: string) => t.db.select().from(seasons).where(eq(seasons.titleId, titleId)).orderBy(asc(seasons.seasonNumber));

  it('TVDB library: matches by search, creates seasons + every episode (paginated) and cross-fills from TMDB', async () => {
    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', year: 2016 });

    await t.app.services.metadata.refreshTitle(show.id);
    const row = await getTitle(show.id);
    expect(row).toMatchObject({
      title: 'Fleabag',
      year: 2016,
      releaseDate: '2016-07-21',
      endDate: '2019-04-08',
      status: 'Ended',
      runtimeMinutes: 26,
      originalLanguage: 'en',
      countries: ['GB'],
      tvdbId: 318226,
      tmdbId: 67070,
      imdbId: 'tt5687612',
      contentRating: 'TV-MA',
      maturityLevel: 18,
      trailerYoutubeKey: 'pmYb1xX1lp8',
      metadataProvider: 'tvdb',
      metadataStatus: 'matched',
      posterKey: tvdbKey('https://artworks.thetvdb.com/banners/posters/318226-1.jpg'),
      backdropKey: tvdbKey('https://artworks.thetvdb.com/banners/fanart/original/318226-1.jpg'),
      thumbKey: tvdbKey('https://artworks.thetvdb.com/banners/fanart/original/318226-2.jpg'),
      // TVDB has no clearlogo for this show → TMDB's logo (cross-fill by the TMDB id from TVDB remote ids).
      logoKey: tmdbKey('/qMmAq6Vt2uFsbFtd3YUzS3hW5aH.png'),
    });
    expect(row.studios.slice(0, 2)).toEqual(['BBC Three', 'BBC One']);
    // Votes / popularity also come from TMDB (TVDB has no ratings).
    expect(row.voteAverage).toBeCloseTo(8.2);
    expect(row.popularity).toBeCloseTo(41.87);

    expect(fake.callsTo(/\/v4\/search\?/)[0]!.url.searchParams.get('year')).toBe('2016');
    expect(fake.callsTo(/episodes\/default\/eng/)).toHaveLength(2);
    expect(fake.callsTo(/\/3\/tv\/67070\?/)).toHaveLength(1);
    expect(fake.callsTo(/\/3\/tv\/67070\/season/)).toHaveLength(0); // episodes come from the primary provider only

    const seasonRows = await listSeasons(show.id);
    expect(seasonRows.map((s) => [s.seasonNumber, s.name, s.tvdbId, s.airDate])).toEqual([
      [1, 'Season 1', 674232, '2016-07-21'],
      [2, 'Season 2', 760198, '2019-03-04'],
    ]);
    expect(seasonRows[0]!.posterKey).toBe(tvdbKey('https://artworks.thetvdb.com/banners/seasons/318226-1.jpg'));

    const eps = await listEpisodes(show.id);
    expect(eps).toHaveLength(12);
    expect(eps[0]).toMatchObject({
      seasonId: seasonRows[0]!.id,
      seasonNumber: 1,
      episodeNumber: 1,
      name: 'Episode 1',
      airDate: '2016-07-21',
      runtimeMinutes: 27,
      tvdbId: 5601001,
      stillKey: tvdbKey('https://artworks.thetvdb.com/banners/episodes/318226/5601001.jpg'),
    });
    expect(eps[11]).toMatchObject({ seasonId: seasonRows[1]!.id, seasonNumber: 2, episodeNumber: 6, airDate: '2019-04-08' });
    expect(eps[11]!.overview).toMatch(/wedding/);

    const credits = await t.db
      .select({ role: titleCredits.role, name: people.name, character: titleCredits.character, tvdbId: people.tvdbId })
      .from(titleCredits)
      .innerJoin(people, eq(people.id, titleCredits.personId))
      .where(eq(titleCredits.titleId, show.id))
      .orderBy(asc(titleCredits.sortOrder));
    expect(credits[0]).toEqual({ role: 'cast', name: 'Phoebe Waller-Bridge', character: 'Fleabag', tvdbId: 412339 });
    expect(credits.filter((c) => c.role !== 'cast').map((c) => c.role)).toEqual(['creator', 'director', 'writer']);

    const genreSlugs = await t.db
      .select({ slug: genres.slug })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(eq(titleGenres.titleId, show.id))
      .orderBy(asc(titleGenres.sortOrder));
    expect(genreSlugs.map((g) => g.slug)).toEqual(['comedy', 'drama']);
  });

  it('TMDB library: shows come from TMDB with seasons from the season endpoints (and TVDB cross-fill only when needed)', async () => {
    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tmdb', country: 'DE' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', year: 2016 });

    await t.app.services.metadata.refreshTitle(show.id);
    expect(await getTitle(show.id)).toMatchObject({
      metadataProvider: 'tmdb',
      tmdbId: 67070,
      tvdbId: 318226,
      contentRating: '16',
      maturityLevel: 16,
      status: 'Ended',
      runtimeMinutes: 27,
      logoKey: tmdbKey('/qMmAq6Vt2uFsbFtd3YUzS3hW5aH.png'),
      thumbKey: tmdbKey('/3ZJ8x1o8qKj0vR8ZQ7cBDGhJ0bL.jpg'),
    });
    expect(fake.callsTo(/\/3\/tv\/67070\/season\/\d/)).toHaveLength(2);
    expect(fake.calls.filter((c) => c.url.host === 'api4.thetvdb.com')).toHaveLength(0); // nothing missing
    const seasonRows = await listSeasons(show.id);
    expect(seasonRows.map((s) => [s.seasonNumber, s.name, s.tmdbId])).toEqual([
      [1, 'Series 1', 79391],
      [2, 'Series 2', 112145],
    ]);
    const eps = await listEpisodes(show.id);
    expect(eps).toHaveLength(12);
    expect(eps[6]).toMatchObject({ seasonNumber: 2, episodeNumber: 1, tmdbId: 1209201, stillKey: tmdbKey('/oQbGQ8Q8cLSPYjLVdo2gnvV9SlU.jpg') });
    const cast = await t.db.select({ id: titleCredits.id }).from(titleCredits).where(and(eq(titleCredits.titleId, show.id), eq(titleCredits.role, 'cast')));
    expect(cast).toHaveLength(8);
  });

  it('TVDB library without a TVDB key falls back to TMDB', async () => {
    await useFakeProviders(t, { tmdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag' });
    await t.app.services.metadata.refreshTitle(show.id);
    expect(await getTitle(show.id)).toMatchObject({ metadataProvider: 'tmdb', tmdbId: 67070, metadataStatus: 'matched' });
  });

  it('TVDB only: no cross-fill, scanner tvdb id used directly', async () => {
    const fake = await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag (2016)', tvdbId: 318226 });
    await t.app.services.metadata.refreshTitle(show.id);
    const row = await getTitle(show.id);
    expect(row).toMatchObject({ title: 'Fleabag', metadataProvider: 'tvdb', logoKey: null, voteAverage: null, metadataStatus: 'matched' });
    expect(row.popularity).toBeGreaterThan(0);
    expect(fake.callsTo(/\/v4\/search/)).toHaveLength(0);
    expect(await listEpisodes(show.id)).toHaveLength(12);
  });

  it('identifies a TVDB show from a TMDB id via TMDB external ids', async () => {
    const fake = await useFakeProviders(t, { tmdb: true, tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'x', tmdbId: 67070 });
    await t.app.services.metadata.refreshTitle(show.id);
    expect(await getTitle(show.id)).toMatchObject({ title: 'Fleabag', tvdbId: 318226, tmdbId: 67070, metadataProvider: 'tvdb' });
    expect(fake.callsTo(/\/3\/tv\/67070\/external_ids/)).toHaveLength(1);
  });

  it('German library: series translation, English episode fallback when TVDB has no German episode list', async () => {
    const fake = await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb', language: 'de', country: 'DE' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', year: 2016 });
    await t.app.services.metadata.refreshTitle(show.id);
    const row = await getTitle(show.id);
    expect(row.overview).toMatch(/Meerschweinchen/);
    expect(row.posterKey).toBe(tvdbKey('https://artworks.thetvdb.com/banners/posters/318226-2.jpg'));
    // No German rating on TVDB → US fallback.
    expect(row).toMatchObject({ contentRating: 'TV-MA', maturityLevel: 18 });
    expect(fake.callsTo(/episodes\/default\/deu/)).toHaveLength(1);
    expect(fake.callsTo(/episodes\/default\/eng/)).toHaveLength(2);
    expect(await listEpisodes(show.id)).toHaveLength(12);
  });

  it('refreshes never clear intro/credits markers or delete episodes that have no provider data', async () => {
    await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', tvdbId: 318226 });
    await t.app.services.metadata.refreshTitle(show.id);
    const [first] = await listEpisodes(show.id);
    await t.db.update(episodes).set({ introStartMs: 5_000, introEndMs: 35_000, creditsStartMs: 1_500_000 }).where(eq(episodes.id, first!.id));
    // A bonus episode the scanner created from a file that TVDB doesn't know.
    const [s2] = (await listSeasons(show.id)).slice(1);
    await t.db.insert(episodes).values({ titleId: show.id, seasonId: s2!.id, seasonNumber: 2, episodeNumber: 7, name: 'Bonus' });

    await t.app.services.metadata.refreshTitle(show.id);
    const after = await listEpisodes(show.id);
    expect(after).toHaveLength(13);
    expect(after.find((e) => e.id === first!.id)).toMatchObject({ introStartMs: 5_000, introEndMs: 35_000, creditsStartMs: 1_500_000, name: 'Episode 1' });
  });

  it('a manual re-match drops the wrong identity’s unused episodes/seasons and overwrites its episode data', async () => {
    await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    // Wrongly matched before: seasons 1, 5 and 9 of some other show.
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', tvdbId: 999, metadataStatus: 'matched' });
    const [s1, s5, s9] = await t.db
      .insert(seasons)
      .values([1, 5, 9].map((n) => ({ titleId: show.id, seasonNumber: n, name: `Wrong season ${n}`, overview: 'Wrong show' })))
      .returning();
    const [wrongPilot, unused, withFile, watched] = await t.db
      .insert(episodes)
      .values([
        { titleId: show.id, seasonId: s1!.id, seasonNumber: 1, episodeNumber: 1, name: 'Wrong pilot', overview: 'Wrong show', introStartMs: 1000, introEndMs: 9000 },
        { titleId: show.id, seasonId: s5!.id, seasonNumber: 5, episodeNumber: 1, name: 'Unused' },
        { titleId: show.id, seasonId: s5!.id, seasonNumber: 5, episodeNumber: 2, name: 'Has a file' },
        { titleId: show.id, seasonId: s5!.id, seasonNumber: 5, episodeNumber: 3, name: 'Was watched' },
        { titleId: show.id, seasonId: s9!.id, seasonNumber: 9, episodeNumber: 1, name: 'Unused too' },
      ])
      .returning();
    await t.db.insert(mediaFiles).values({ libraryId: lib.id, titleId: show.id, episodeId: withFile!.id, path: '/media/shows/x/S05E02.mkv', sizeBytes: 1, mtimeMs: 1 });
    const viewer = await t.createUser();
    await t.db.insert(watchProgress).values({ profileId: viewer.profileId, titleId: show.id, episodeId: watched!.id, positionMs: 60_000, durationMs: 1_500_000 });

    await t.app.services.metadata.applyMatch(show.id, 'tvdb', 318226);

    const eps = await listEpisodes(show.id);
    expect(eps).toHaveLength(14); // 12 from TVDB + the two the user can see
    expect(eps.map((e) => e.id)).not.toContain(unused!.id);
    expect(eps.map((e) => e.id)).toEqual(expect.arrayContaining([withFile!.id, watched!.id]));
    // Same row (keeps its id and markers), data of the new identity — even the "Episode 1" placeholder name.
    expect(eps.find((e) => e.id === wrongPilot!.id)).toMatchObject({ name: 'Episode 1', introStartMs: 1000, introEndMs: 9000 });
    expect(eps.find((e) => e.id === wrongPilot!.id)!.overview).toMatch(/café is failing/);
    expect((await listSeasons(show.id)).map((s) => s.seasonNumber)).toEqual([1, 2, 5]);
    expect((await listSeasons(show.id))[0]!.overview).toBeNull();
  });

  it('a TVDB 404 for an unknown remote id falls through to the title search', async () => {
    const fake = await useFakeProviders(t, { tvdb: true });
    fake.intercept(/\/v4\/search\/remoteid\//, () => new Response(JSON.stringify(fixture('tvdb/error-404.json')), { status: 404 }));
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', year: 2016, imdbId: 'tt5687612' });
    await t.app.services.metadata.refreshTitle(show.id);
    expect(await getTitle(show.id)).toMatchObject({ tvdbId: 318226, metadataStatus: 'matched' });
    expect(fake.callsTo(/\/v4\/search\/remoteid\//)).toHaveLength(1);
    expect(fake.callsTo(/\/v4\/search\?/).length).toBeGreaterThan(0);
  });

  it('refreshShowEpisodes adds missing episodes for a matched show (fill only, rate-limited)', async () => {
    const fake = await useFakeProviders(t, { tvdb: true });
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const show = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', tvdbId: 318226, metadataStatus: 'matched' });
    const [season] = await t.db.insert(seasons).values({ titleId: show.id, seasonNumber: 1, name: 'Season 1' }).returning();
    await t.db.insert(episodes).values({ titleId: show.id, seasonId: season!.id, seasonNumber: 1, episodeNumber: 1, name: 'My Custom Name' });

    await t.app.services.metadata.refreshShowEpisodes(show.id);
    const eps = await listEpisodes(show.id);
    expect(eps).toHaveLength(12);
    expect(eps[0]).toMatchObject({ name: 'My Custom Name', tvdbId: 5601001 }); // existing values kept, gaps filled
    expect(eps[0]!.stillKey).not.toBeNull();
    expect(await getTitle(show.id)).toMatchObject({ title: 'Fleabag', overview: null }); // title fields untouched

    const before = fake.calls.length;
    await t.app.services.metadata.refreshShowEpisodes(show.id); // cooldown
    expect(fake.calls.length).toBe(before);

    // Unmatched shows and movies are a no-op.
    const unmatched = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Unknown' });
    await t.app.services.metadata.refreshShowEpisodes(unmatched.id);
    expect(await listEpisodes(unmatched.id)).toHaveLength(0);
  });

  it('metadata.refresh-continuing queues airing shows and failed titles daily', async () => {
    await useFakeProviders(t, { tvdb: true });
    expect((t.jobs as InlineJobQueue).scheduled).toContainEqual(expect.objectContaining({ name: METADATA_JOBS.refreshContinuing }));
    const lib = await createLibrary(t, { type: 'shows', metadataProvider: 'tvdb' });
    const airing = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Fleabag', tvdbId: 318226, status: 'Continuing', metadataStatus: 'matched' });
    await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Ended Show', tvdbId: 1, status: 'Ended', metadataStatus: 'matched' });
    const failed = await createTitle(t, { libraryId: lib.id, type: 'show', title: 'Retry Me', metadataStatus: 'failed' });

    const jobs = t.jobs as InlineJobQueue;
    jobs.autoRun = false;
    const before = jobs.enqueued.length;
    await jobs.run(METADATA_JOBS.refreshContinuing, {});
    const queued = jobs.enqueued.slice(before).filter((j) => j.name === METADATA_JOBS.refreshTitle);
    expect(queued.map((j) => (j.data as { titleId: string }).titleId).sort()).toEqual([airing.id, failed.id].sort());

    jobs.autoRun = true;
    await jobs.run(METADATA_JOBS.refreshTitle, { titleId: airing.id });
    expect(await listEpisodes(airing.id)).toHaveLength(12);
  });

  it('candidate search ranks provider results for the fix-match dialog', async () => {
    await useFakeProviders(t, { tmdb: true, tvdb: true });
    const tvdb = await t.app.services.metadata.searchCandidates({ type: 'show', query: 'Fleabag', year: 2016, provider: 'tvdb' });
    expect(tvdb).toEqual([
      {
        provider: 'tvdb',
        providerId: 318226,
        type: 'show',
        title: 'Fleabag',
        year: 2016,
        overview: fixture('tvdb/search-fleabag.json').data[0].overview,
        posterUrl: 'https://artworks.thetvdb.com/banners/posters/318226-1.jpg',
      },
    ]);
    const tmdb = await t.app.services.metadata.searchCandidates({ type: 'show', query: 'Fleabag', provider: 'tmdb' });
    expect(tmdb.map((c) => c.providerId)).toEqual([67070, 37284]);
    expect(tmdb[0]!.posterUrl).toBe('https://image.tmdb.org/t/p/w342/27vEYsRKa3eAniwmoccOoluEXQ1.jpg');
    // year filter with no hit → year-less retry
    const retry = await t.app.services.metadata.searchCandidates({ type: 'show', query: 'Fleabag', year: 2030, provider: 'tvdb' });
    expect(retry.map((c) => c.providerId)).toEqual([318226, 250452]);
    expect(metadataOf(t)).toBeDefined();
  });
});
