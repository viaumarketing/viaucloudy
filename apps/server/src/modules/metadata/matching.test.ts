import { describe, expect, it } from 'vitest';
import { LruCache, mapLimit, retryAfterMs, Semaphore } from './http';
import { fromAlpha3Country, fromTvdbLanguage, toAlpha3Country, toTvdbLanguage } from './locale';
import { isConfident, normalizeTitle, pickBestMatch, rankCandidates, scoreCandidate, titleSimilarity, yearBonus } from './matching';
import { canonicalGenres, isoDate, pickContentRating, slugify, sortTitleOf, youtubeKey } from './model';
import { nextPage } from './tvdb-client';
import { mergeEpisodeTranslations, tvdbImage, tvdbRemoteIds } from './tvdb-mapper';

const c = (title: string, year: number | null, extra: { originalTitle?: string; aliases?: string[]; popularity?: number; id?: number } = {}) => ({
  providerId: extra.id ?? 1,
  title,
  year,
  originalTitle: extra.originalTitle ?? null,
  aliases: extra.aliases,
  popularity: extra.popularity ?? 0,
});

describe('metadata matching scorer', () => {
  it('normalizes case, punctuation, diacritics, "&" and a leading article', () => {
    expect(normalizeTitle('The Lord of the Rings: The Fellowship of the Ring')).toBe('lord of the rings the fellowship of the ring');
    expect(normalizeTitle('Amélie')).toBe('amelie');
    expect(normalizeTitle("Marvel's Agents of S.H.I.E.L.D.")).toBe('marvels agents of s h i e l d');
    expect(normalizeTitle('Law & Order')).toBe('law and order');
    expect(normalizeTitle('進撃の巨人')).toBe('進撃の巨人');
    expect(normalizeTitle('A')).toBe('a'); // an article alone is a title
  });

  it('scores similarity between 0 and 1', () => {
    expect(titleSimilarity('Big Buck Bunny', 'big buck bunny')).toBe(1);
    expect(titleSimilarity('The Office', 'Office')).toBe(1);
    expect(titleSimilarity('Spider Man', 'Spiderman')).toBeGreaterThan(0.95);
    expect(titleSimilarity('Big Buck Bunny', 'Big Buck Bunny: Behind the Scenes')).toBeLessThan(0.7);
    expect(titleSimilarity('Fleabag', 'Fleabag Monkeyface')).toBeLessThan(0.7);
    expect(titleSimilarity('', 'x')).toBe(0);
  });

  it('rewards exact years, tolerates off-by-one and penalizes distant years', () => {
    expect(yearBonus(2008, 2008)).toBe(20);
    expect(yearBonus(2008, 2009)).toBe(10);
    expect(yearBonus(2008, 2015)).toBe(-30);
    expect(yearBonus(null, 2015)).toBe(0);
    expect(yearBonus(2015, null)).toBe(0);
  });

  it('picks the exact title + year over near misses', () => {
    const best = pickBestMatch({ title: 'Big Buck Bunny', year: 2008 }, [
      c('Big Buck Bunny: Behind the Scenes', 2008, { id: 2, popularity: 50 }),
      c('Bunny', 2017, { id: 3 }),
      c('Big Buck Bunny', 2008, { id: 1, popularity: 12 }),
    ]);
    expect(best?.candidate.providerId).toBe(1);
    expect(best!.score).toBeGreaterThan(120);
  });

  it('uses the year to tell remakes apart', () => {
    const candidates = [c('Dune', 1984, { id: 841, popularity: 30 }), c('Dune', 2021, { id: 438631, popularity: 90 })];
    expect(pickBestMatch({ title: 'Dune', year: 1984 }, candidates)?.candidate.providerId).toBe(841);
    expect(pickBestMatch({ title: 'Dune', year: 2021 }, candidates)?.candidate.providerId).toBe(438631);
  });

  it('breaks ties by popularity when the year is unknown', () => {
    const best = pickBestMatch({ title: 'The Office', year: null }, [
      c('The Office', 2001, { id: 2996, popularity: 25 }),
      c('The Office', 2005, { id: 2316, popularity: 180 }),
    ]);
    expect(best?.candidate.providerId).toBe(2316);
  });

  it('matches the original title and aliases', () => {
    const best = pickBestMatch({ title: 'Le Fabuleux Destin d’Amélie Poulain', year: 2001 }, [
      c('Amélie', 2001, { id: 194, originalTitle: "Le Fabuleux Destin d'Amélie Poulain" }),
    ]);
    expect(best?.candidate.providerId).toBe(194);
    expect(pickBestMatch({ title: 'Fleabag Monkey Face', year: 2011 }, [c('Fleabag Monkeyface', 2011, { aliases: ['Fleabag Monkey Face'] })])).not.toBeNull();
  });

  it('accepts a year that is off by one but rejects a distant one', () => {
    expect(pickBestMatch({ title: 'Fleabag', year: 2017 }, [c('Fleabag', 2016)])).not.toBeNull();
    expect(pickBestMatch({ title: 'Fleabag', year: 2005 }, [c('Fleabag', 2016)])).toBeNull();
  });

  it('rejects weak matches (threshold)', () => {
    expect(pickBestMatch({ title: 'Totally Unknown Home Video', year: 2019 }, [c('Home Alone', 1990, { popularity: 100 })])).toBeNull();
    expect(pickBestMatch({ title: 'Fleabag', year: 2016 }, [c('Fleabag Monkeyface', 2011)])).toBeNull();
    expect(pickBestMatch({ title: 'Anything', year: null }, [])).toBeNull();
    const weak = scoreCandidate({ title: 'Bunny', year: 2008 }, c('Big Buck Bunny', 2008));
    expect(isConfident(weak)).toBe(false);
  });

  it('ranks all candidates best first', () => {
    const ranked = rankCandidates({ title: 'Fleabag', year: 2016 }, [c('Fleabag Monkeyface', 2011, { id: 2 }), c('Fleabag', 2016, { id: 1 })]);
    expect(ranked.map((r) => r.candidate.providerId)).toEqual([1, 2]);
  });
});

describe('metadata helpers', () => {
  it('builds sort titles, slugs and dates', () => {
    expect(sortTitleOf('The Office')).toBe('Office');
    expect(sortTitleOf('An American Tail')).toBe('American Tail');
    expect(sortTitleOf('A Quiet Place')).toBe('Quiet Place');
    expect(sortTitleOf('Avatar')).toBe('Avatar');
    expect(sortTitleOf('The')).toBe('The');
    expect(slugify('Sci-Fi & Fantasy')).toBe('sci-fi-and-fantasy');
    expect(slugify('Ciência & Ficção')).toBe('ciencia-and-ficcao');
    expect(isoDate('2008-05-30T00:00:00.000Z')).toBe('2008-05-30');
    expect(isoDate('')).toBeNull();
    expect(isoDate('0000-00-00')).toBeNull();
  });

  it('extracts YouTube keys', () => {
    expect(youtubeKey('https://www.youtube.com/watch?v=pmYb1xX1lp8')).toBe('pmYb1xX1lp8');
    expect(youtubeKey('https://youtu.be/YE7VzlLtp-4')).toBe('YE7VzlLtp-4');
    expect(youtubeKey('https://www.youtube.com/embed/aqz-KE-bpKQ?rel=0')).toBe('aqz-KE-bpKQ');
    expect(youtubeKey('https://vimeo.com/1084537')).toBeNull();
  });

  it('canonicalizes combined TV genres onto movie genres', () => {
    expect(canonicalGenres('Sci-Fi & Fantasy', 'Sci-Fi & Fantasy', 10765).map((g) => g.slug)).toEqual(['science-fiction', 'fantasy']);
    expect(canonicalGenres('Science Fiction', 'Science-fiction', 878)).toEqual([{ name: 'Science-fiction', slug: 'science-fiction', tmdbId: 878 }]);
    expect(canonicalGenres('Children', 'Children', null)).toEqual([{ name: 'Kids', slug: 'kids', tmdbId: null }]);
    expect(canonicalGenres('Drama', 'Drame', 18)).toEqual([{ name: 'Drame', slug: 'drama', tmdbId: 18 }]);
  });

  it('picks the library country certification with a US fallback', () => {
    expect(pickContentRating({ US: 'PG', GB: 'U' }, 'gb')).toBe('U');
    expect(pickContentRating({ US: 'PG', GB: 'U' }, 'FR')).toBe('PG');
    expect(pickContentRating({ GB: 'U' }, 'FR')).toBeNull();
  });

  it('maps locales between TMDB and TVDB conventions', () => {
    expect(toTvdbLanguage('en')).toBe('eng');
    expect(toTvdbLanguage('pt-BR')).toBe('por');
    expect(toTvdbLanguage('xx')).toBe('eng');
    expect(fromTvdbLanguage('deu')).toBe('de');
    expect(fromTvdbLanguage('ger')).toBe('de');
    expect(fromTvdbLanguage('qqq')).toBeNull();
    expect(toAlpha3Country('gb')).toBe('gbr');
    expect(fromAlpha3Country('usa')).toBe('US');
    expect(fromAlpha3Country('US')).toBe('US');
  });

  it('normalizes TVDB images and remote ids', () => {
    expect(tvdbImage('/banners/posters/1-1.jpg')?.url).toBe('https://artworks.thetvdb.com/banners/posters/1-1.jpg');
    expect(tvdbImage('posters/1-1.jpg')?.url).toBe('https://artworks.thetvdb.com/banners/posters/1-1.jpg');
    expect(tvdbImage('http://artworks.thetvdb.com/banners/a.png')?.url).toBe('https://artworks.thetvdb.com/banners/a.png');
    expect(tvdbImage('https://artworks.thetvdb.com/banners/a.svg')).toBeNull();
    expect(tvdbImage(null)).toBeNull();
    expect(
      tvdbRemoteIds([
        { id: 'tt5687612', type: 2, sourceName: 'IMDB' },
        { id: '67070', type: 12, sourceName: 'TheMovieDB.com' },
        { id: 'Q1', type: 18, sourceName: 'Wikidata' },
      ]),
    ).toEqual({ imdbId: 'tt5687612', tmdbId: 67070 });
    expect(tvdbRemoteIds([{ id: 'not-an-imdb-id', sourceName: 'IMDB' }])).toEqual({ imdbId: null, tmdbId: null });
  });

  it('merges translated episode lists with the English fallback', () => {
    const de = [{ id: 1, number: 1, seasonNumber: 1, name: 'Folge 1', overview: null }];
    const en = [
      { id: 1, number: 1, seasonNumber: 1, name: 'Episode 1', overview: 'English overview' },
      { id: 2, number: 2, seasonNumber: 1, name: 'Episode 2', overview: 'Second' },
    ];
    expect(mergeEpisodeTranslations(de, en)).toEqual([
      { id: 1, number: 1, seasonNumber: 1, name: 'Folge 1', overview: 'English overview' },
      en[1],
    ]);
    expect(mergeEpisodeTranslations([], en)).toBe(en);
  });

  it('parses TVDB pagination links', () => {
    expect(nextPage('https://api4.thetvdb.com/v4/series/1/episodes/default/eng?page=3')).toBe(3);
    expect(nextPage('?page=1')).toBe(1);
    expect(nextPage(null)).toBeNull();
  });
});

describe('metadata http primitives', () => {
  it('parses Retry-After seconds and dates', () => {
    expect(retryAfterMs('3')).toBe(3000);
    expect(retryAfterMs(new Date(Date.UTC(2030, 0, 1, 0, 0, 10)).toUTCString(), Date.UTC(2030, 0, 1, 0, 0, 0))).toBe(10_000);
    expect(retryAfterMs(null)).toBeNull();
    expect(retryAfterMs('soon')).toBeNull();
  });

  it('LRU evicts the least recently used entry and expires by TTL', async () => {
    const lru = new LruCache<number>(2, 1000);
    lru.set('a', 1);
    lru.set('b', 2);
    expect(lru.get('a')).toBe(1); // a is now most recent
    lru.set('c', 3);
    expect(lru.get('b')).toBeUndefined();
    expect(lru.get('a')).toBe(1);
    expect(lru.get('c')).toBe(3);
    const short = new LruCache<number>(2, 1);
    short.set('x', 1);
    await new Promise((r) => setTimeout(r, 5));
    expect(short.get('x')).toBeUndefined();
  });

  it('Semaphore / mapLimit bound concurrency and keep order', async () => {
    let active = 0;
    let peak = 0;
    const sem = new Semaphore(3);
    const results = await mapLimit(Array.from({ length: 20 }, (_, i) => i), 10, (i) =>
      sem.run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 2));
        active--;
        return i * 2;
      }),
    );
    expect(peak).toBe(3);
    expect(results).toEqual(Array.from({ length: 20 }, (_, i) => i * 2));
  });
});
