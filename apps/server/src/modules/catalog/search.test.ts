import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SearchResponse } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { requester, seedCredit, seedLibrary, seedMovie, seedPerson, seedShow } from './catalog.fixtures';
import { escapeLike, foldText, normalizeQuery, prefixTsQuery, suggestionsFor } from './search';

describe('catalog search', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());

  describe('query building (unit)', () => {
    it('reduces input to letter/digit tokens so tsquery operators never reach Postgres', () => {
      expect(normalizeQuery("  foo & | ! :* (bar) <-> 'baz' \\ ")).toEqual({ text: "foo & | ! :* (bar) <-> 'baz' \\", tokens: ['foo', 'bar', 'baz'] });
      expect(prefixTsQuery(['foo', 'bar'])).toBe('foo:* & bar:*');
      expect(prefixTsQuery([])).toBeNull();
      expect(normalizeQuery('Amélie  Poulain').tokens).toEqual(['amélie', 'poulain']);
      expect(normalizeQuery('ＦＵＬＬ　width').tokens).toEqual(['full', 'width']);
      expect(escapeLike('100%_off\\')).toBe('100\\%\\_off\\\\');
    });

    it('drops control and invisible format characters (Postgres rejects NUL in text)', () => {
      expect(normalizeQuery('incep\u0000tion')).toEqual({ text: 'incep tion', tokens: ['incep', 'tion'] });
      expect(normalizeQuery('\u0000\u0007')).toEqual({ text: '', tokens: [] });
      expect(normalizeQuery('In\u00ADcep\u200Btion\u200E')).toEqual({ text: 'Inception', tokens: ['inception'] });
      expect(normalizeQuery('a\tb\nc')).toEqual({ text: 'a b c', tokens: ['a', 'b', 'c'] });
    });

    it('folds accents and case like the SQL searchFold', () => {
      expect(foldText('Pokémon')).toBe('pokemon');
      expect(foldText('Ame\u0301lie')).toBe('amelie'); // decomposed (NFD) input
      expect(foldText('Straße ÆON Œuvre')).toBe('strasse aeon oeuvre');
      expect(suggestionsFor(normalizeQuery('poke'), [], ['Pokémon: Detective Pikachu'])).toEqual(['Pokémon']);
      expect(suggestionsFor(normalizeQuery('mise'), ['Misérable Genre'], [])).toEqual(['Misérable Genre']);
    });

    it('suggests genre names and title words for the last token', () => {
      const q = normalizeQuery('the bre');
      expect(suggestionsFor(q, ['Drama', 'Breakdance'], ['Breaking Bad', 'Bread & Roses', 'Umbrella'])).toEqual(['Breakdance', 'Breaking', 'Bread']);
      expect(suggestionsFor(normalizeQuery(''), ['Drama'], ['X'])).toEqual([]);
    });
  });

  describe('GET /search', () => {
    let adult: TestUser;
    let kid: TestUser;

    beforeAll(async () => {
      await t.reset();
      adult = await t.createUser();
      kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'Inception', genres: ['Science Fiction'], popularity: 80, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Interstellar', genres: ['Science Fiction', 'Drama'], popularity: 70, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Umbrellas of Cherbourg', genres: ['Romance'], popularity: 90, maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Amélie', originalTitle: 'Le Fabuleux Destin d’Amélie Poulain', genres: ['Comedy'], popularity: 40, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Toy Story', genres: ['Animation', 'Family'], popularity: 60, maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Brutal Revenge', genres: ['Action'], popularity: 99, maturityLevel: 18 });
      await seedMovie(t, movies, { title: 'Bre Hidden', popularity: 99, maturityLevel: 0, isHidden: true });
      const { show: bb } = await seedShow(t, shows, {
        title: 'Breaking Bad',
        genres: ['Drama', 'Crime'],
        popularity: 50,
        maturityLevel: 18,
        seasons: [{ number: 1, episodes: 1 }],
      });
      const { show: bluey } = await seedShow(t, shows, { title: 'Bluey', genres: ['Animation', 'Kids'], popularity: 30, maturityLevel: 0, seasons: [{ number: 1, episodes: 1 }] });
      // Accented / typographic titles (low popularity so the popular-titles expectations stay unchanged).
      await seedMovie(t, movies, { title: 'Pokémon: Detective Pikachu', genres: ['Family'], popularity: 5, maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Les Misérables', genres: ['Drama'], popularity: 6, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Ocean’s Eleven', genres: ['Crime'], popularity: 7, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Die Straße', popularity: 8, maturityLevel: 13 });
      await seedMovie(t, movies, { title: 'Cafe\u0301 Society', popularity: 9, maturityLevel: 13 }); // stored decomposed (NFD)
      const cranston = await seedPerson(t, 'Bryan Cranston', 'profile-bc');
      const voice = await seedPerson(t, 'Dave McCormack');
      await seedCredit(t, bb.id, cranston.id, 'cast', { character: 'Walter White' });
      await seedCredit(t, bluey.id, voice.id, 'cast', { character: 'Bandit' });
    });

    const search = async (user: TestUser, q: string, extra = '') => {
      const res = await req('GET', `/search?q=${encodeURIComponent(q)}${extra}`, user.token);
      expect(res.statusCode, res.body).toBe(200);
      return res.json<SearchResponse>();
    };
    const titlesOf = (r: SearchResponse) => r.results.map((c) => c.title);

    it('tolerates typos', async () => {
      expect(titlesOf(await search(adult, 'incepton'))[0]).toBe('Inception');
      expect(titlesOf(await search(adult, 'intersteller'))[0]).toBe('Interstellar');
      expect(titlesOf(await search(adult, 'braking bad'))[0]).toBe('Breaking Bad');
    });

    it('matches word prefixes and ranks prefix matches before substring matches', async () => {
      const r = await search(adult, 'bre');
      // "Breaking Bad" is a title prefix; "Umbrellas …" only contains "bre" (more popular, still after).
      expect(titlesOf(r)[0]).toBe('Breaking Bad');
      expect(titlesOf(r)).toContain('Umbrellas of Cherbourg');
      expect(titlesOf(r).indexOf('Umbrellas of Cherbourg')).toBeGreaterThan(0);
      expect(titlesOf(r)).not.toContain('Bre Hidden');
      expect(r.suggestions).toContain('Breaking');
      expect(titlesOf(await search(adult, 'Breaking Bad'))[0]).toBe('Breaking Bad');
      expect(titlesOf(await search(adult, 'bad'))).toContain('Breaking Bad'); // second-word prefix
    });

    it('searches original titles and accented text', async () => {
      expect(titlesOf(await search(adult, 'fabuleux'))[0]).toBe('Amélie');
      expect(titlesOf(await search(adult, 'amélie'))[0]).toBe('Amélie');
    });

    it('is accent- and case-insensitive (typed without diacritics, with typos, NFD storage)', async () => {
      expect(titlesOf(await search(adult, 'pokemon'))[0]).toBe('Pokémon: Detective Pikachu');
      expect(titlesOf(await search(adult, 'POKÉMON'))[0]).toBe('Pokémon: Detective Pikachu');
      expect(titlesOf(await search(adult, 'pokemn'))[0]).toBe('Pokémon: Detective Pikachu'); // typo + missing accent
      expect(titlesOf(await search(adult, 'detective'))[0]).toBe('Pokémon: Detective Pikachu'); // word prefix
      expect(titlesOf(await search(adult, 'les miserables'))[0]).toBe('Les Misérables');
      expect(titlesOf(await search(adult, 'miser'))).toContain('Les Misérables');
      expect(titlesOf(await search(adult, 'amelie'))[0]).toBe('Amélie');
      expect(titlesOf(await search(adult, "ocean's eleven"))[0]).toBe('Ocean’s Eleven'); // straight vs curly apostrophe
      expect(titlesOf(await search(adult, 'strasse'))[0]).toBe('Die Straße');
      expect(titlesOf(await search(adult, 'café society'))[0]?.normalize('NFC')).toBe('Café Society');
      expect(titlesOf(await search(adult, 'cafe'))[0]?.normalize('NFC')).toBe('Café Society');
      // Exact (folded) title beats a more popular prefix match.
      expect(titlesOf(await search(adult, 'AMELIE'))[0]).toBe('Amélie');
      expect((await search(adult, 'poke')).suggestions).toContain('Pokémon');
    });

    it('tolerates NUL and control characters in the query', async () => {
      expect((await search(adult, '\u0000')).results.length).toBeGreaterThan(0); // nothing left → popular titles
      expect(titlesOf(await search(adult, 'incep\u0000tion'))).toContain('Inception');
      await search(adult, 'abc\u0000def\u0007\u001b[0m');
    });

    it('is safe against tsquery / LIKE / SQL injection', async () => {
      for (const q of ['foo & | ! :*', "'; drop table titles; --", '\\', '((', 'a:*b', '<->', '!inception', 'inception:*&|']) {
        await search(adult, q);
      }
      expect(titlesOf(await search(adult, '!inception'))).toContain('Inception');
      // Literal wildcards: "%%" must not match everything.
      expect((await search(adult, '%%')).results).toEqual([]);
      expect((await search(adult, '__')).results).toEqual([]);
      expect((await req('GET', `/search?q=${'x'.repeat(201)}`, adult.token)).statusCode).toBe(400);
    });

    it('finds people and the titles they appear in', async () => {
      const r = await search(adult, 'cranston');
      expect(r.people).toEqual([{ id: expect.any(String), name: 'Bryan Cranston', profileImage: 'profile-bc' }]);
      expect(titlesOf(r)).toContain('Breaking Bad');
      const typo = await search(adult, 'brian cranston');
      expect(typo.people.map((p) => p.name)).toContain('Bryan Cranston');
    });

    it('finds people without typing their accents', async () => {
      const movies = await seedLibrary(t, { type: 'movies' });
      const film = await seedMovie(t, movies, { title: 'Ensemble Piece', popularity: 1, maturityLevel: 13 });
      for (const name of ['Zoë Kravitz', 'Renée Zellweger', 'Gérard Depardieu']) await seedCredit(t, film.id, (await seedPerson(t, name)).id, 'cast');
      expect((await search(adult, 'zoe')).people.map((p) => p.name)).toEqual(['Zoë Kravitz']);
      expect((await search(adult, 'RENEE')).people.map((p) => p.name)).toEqual(['Renée Zellweger']);
      expect((await search(adult, 'gerard dep')).people.map((p) => p.name)).toEqual(['Gérard Depardieu']);
      expect(titlesOf(await search(adult, 'depardieu'))).toEqual(['Ensemble Piece']); // via the person
      expect((await search(kid, 'zoe')).people).toEqual([]); // still maturity-filtered
    });

    it('filters titles and people by maturity', async () => {
      const r = await search(kid, 'bre');
      expect(titlesOf(r)).not.toContain('Breaking Bad');
      expect(titlesOf(r)).not.toContain('Brutal Revenge');
      expect((await search(kid, 'cranston')).people).toEqual([]);
      expect((await search(kid, 'cranston')).results).toEqual([]);
      expect((await search(kid, 'mccormack')).results.map((c) => c.title)).toEqual(['Bluey']);
      expect((await search(kid, '')).results.every((c) => c.maturityLevel <= 7)).toBe(true);
    });

    it('returns popular titles and genre suggestions for an empty query', async () => {
      const r = await search(adult, '', '&limit=3');
      expect(titlesOf(r)).toEqual(['Brutal Revenge', 'Umbrellas of Cherbourg', 'Inception']);
      expect(r.people).toEqual([]);
      expect(r.suggestions.length).toBeGreaterThan(0);
      expect(r.suggestions).toContain('Science Fiction');
    });

    it('suggests genres', async () => {
      expect((await search(adult, 'scien')).suggestions).toContain('Science Fiction');
    });

    it('respects the limit', async () => {
      expect((await search(adult, 'e', '&limit=2')).results.length).toBeLessThanOrEqual(2);
      expect((await req('GET', '/search?q=a&limit=0', adult.token)).statusCode).toBe(400);
    });
  });
});
