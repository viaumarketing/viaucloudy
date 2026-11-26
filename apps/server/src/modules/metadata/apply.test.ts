import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { genres, people, titleCredits, titleGenres, titles } from '../../db/schema';
import { applyMetadata } from './apply';
import type { NormalizedCredit, NormalizedGenre, NormalizedTitle } from './model';
import { createLibrary, createTitle } from './test-support';

/** A bare normalized record (only what a test sets matters). */
function normalized(overrides: Partial<NormalizedTitle> = {}): NormalizedTitle {
  return {
    provider: 'tmdb',
    type: 'movie',
    tmdbId: null,
    tvdbId: null,
    imdbId: null,
    title: null,
    originalTitle: null,
    overview: null,
    tagline: null,
    releaseDate: null,
    endDate: null,
    status: null,
    runtimeMinutes: null,
    originalLanguage: null,
    countries: [],
    studios: [],
    popularity: null,
    voteAverage: null,
    voteCount: null,
    contentRatings: {},
    trailerYoutubeKey: null,
    genres: [],
    credits: [],
    images: { poster: null, backdrop: null, thumb: null, logo: null },
    collection: null,
    seasons: null,
    episodes: null,
    ...overrides,
  };
}

describe('metadata: applyMetadata', () => {
  let t: TestContext;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('concurrent refreshes sharing genres and people in different orders do not deadlock', async () => {
    const lib = await createLibrary(t);
    const genreList: NormalizedGenre[] = Array.from({ length: 40 }, (_, i) => ({ name: `Genre ${i}`, slug: `genre-${i}`, tmdbId: 1000 + i }));
    const castList: NormalizedCredit[] = Array.from({ length: 60 }, (_, i) => ({
      role: 'cast',
      name: `Actor ${i}`,
      character: null,
      tmdbId: 5000 + i,
      tvdbId: null,
      image: null,
    }));
    const tvdbCast: NormalizedCredit[] = castList.map((c, i) => ({ ...c, tmdbId: null, tvdbId: 9000 + i }));
    const ctx = { language: 'en', country: 'US' };

    // The shared rows exist already, so every upsert below takes row locks on the same rows.
    const seed = await createTitle(t, { libraryId: lib.id, title: 'Seed' });
    await applyMetadata(t.db, { row: seed, data: normalized({ title: 'Seed', genres: genreList, credits: [...castList, ...tvdbCast] }), mode: 'replace', ctx, keys: new Map() });

    for (let round = 0; round < 3; round++) {
      const rows = await Promise.all(Array.from({ length: 6 }, (_, i) => createTitle(t, { libraryId: lib.id, title: `Movie ${round}-${i}` })));
      const results = await Promise.allSettled(
        rows.map((row, i) => {
          const flip = i % 2 === 1;
          const order = <T>(list: T[]) => (flip ? [...list].reverse() : list);
          const data = normalized({ title: row.title, genres: order(genreList), credits: [...order(castList), ...order(tvdbCast)] });
          return applyMetadata(t.db, { row, data, mode: 'replace', ctx, keys: new Map() });
        }),
      );
      const failures = results.filter((r) => r.status === 'rejected').map((r) => String((r as PromiseRejectedResult).reason));
      expect(failures).toEqual([]);
    }
    expect(await t.db.select().from(genres)).toHaveLength(40);
    expect(await t.db.select().from(people)).toHaveLength(120);
    // Provider order is still what title_genres / title_credits record.
    const [flipped] = await t.db.select({ id: titles.id }).from(titles).where(eq(titles.title, 'Movie 0-1'));
    const order = await t.db
      .select({ slug: genres.slug, sortOrder: titleGenres.sortOrder })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(eq(titleGenres.titleId, flipped!.id));
    expect(order.find((g) => g.sortOrder === 0)?.slug).toBe('genre-39');
    expect(await t.db.select().from(titleCredits).where(eq(titleCredits.titleId, flipped!.id))).toHaveLength(120);
  });
});
