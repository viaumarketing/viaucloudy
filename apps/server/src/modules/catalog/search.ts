import { and, desc, eq, inArray, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { SearchResponse } from '@viaucloudy/contracts';
import { genres, libraries, people, titleCredits, titleGenres, titles } from '../../db/schema';
import { searchFold } from '../../db/schema/_fold';
import { titleVisibility } from '../../services/visibility';
import { cardsInOrder } from './cards';
import type { CatalogContext } from './context';
import { listTitleIds, POPULARITY_KEYS } from './listing';
import { visibleGenreCounts } from './rows';

const MAX_TOKENS = 8;
const PEOPLE_LIMIT = 8;
/** Titles of at most this many matching people are appended to the results. */
const PEOPLE_FOR_TITLES = 3;
const SUGGESTIONS_LIMIT = 8;

export interface NormalizedQuery {
  /**
   * Trimmed, NFKC-normalised, whitespace-collapsed query without control / format characters (Postgres rejects
   * NUL in text values). Always bound as a parameter, never interpolated.
   */
  text: string;
  /** Lower-case letter/digit runs — the only thing that reaches to_tsquery. */
  tokens: string[];
}

export function normalizeQuery(raw: string): NormalizedQuery {
  const text = raw
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '') // zero-width spaces, soft hyphens, bidi marks: invisible, drop them
    .replace(/[\p{Cc}\s]+/gu, ' ') // NUL and other control characters act as separators
    .trim()
    .slice(0, 100);
  const tokens = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_TOKENS);
  return { text, tokens };
}

/** JS twin of the SQL `searchFold` for in-memory matching (suggestions): lower-case, diacritics stripped. */
export const foldText = (s: string): string =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe');

/**
 * Prefix tsquery from user input: every token becomes `token:*`, joined with `&`. Tokens consist of letters and
 * digits only, so tsquery operators (& | ! : * ( ) < - >), quotes and backslashes can never reach the parser.
 */
export function prefixTsQuery(tokens: string[]): string | null {
  return tokens.length ? tokens.map((t) => `${t}:*`).join(' & ') : null;
}

/** Escape LIKE wildcards so user input matches literally (with the default `\` escape character). */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * GET /search. Titles are ranked in tiers — exact title, title prefix, word-prefix (full-text `token:*`),
 * substring, then typo-tolerant trigram matches — and by similarity / popularity inside a tier. Matching people
 * contribute the titles they appear in after the direct matches. An empty query returns popular titles.
 *
 * Title matching is accent- and case-insensitive: both sides go through `searchFold` ("pokemon" finds
 * "Pokémon"), and the LIKE / `%` / `<%` predicates on the folded title are served by the
 * `titles_title_folded_trgm_idx` expression index (the folded query is constant-folded at plan time).
 */
export async function search(ctx: CatalogContext, rawQuery: string, limit: number): Promise<SearchResponse> {
  const q = normalizeQuery(rawQuery);
  if (!q.text || (!q.tokens.length && q.text.length < 2)) return emptySearch(ctx, limit);

  const tsq = prefixTsQuery(q.tokens);
  const escaped = escapeLike(q.text);
  // LIKE wildcards are escaped before folding; searchFold never produces or removes `%`, `_` or `\`.
  const folded = searchFold(sql`${q.text}`);
  const foldedContains = searchFold(sql`${`%${escaped}%`}`);
  const foldedPrefix = searchFold(sql`${`${escaped}%`}`);
  const foldedWordPrefix = searchFold(sql`${`% ${escaped}%`}`);
  const fts: SQL = tsq ? sql`${titles.searchVector} @@ to_tsquery('simple', ${tsq})` : sql`false`;
  const title = searchFold(titles.title);
  const original = searchFold(sql`coalesce(${titles.originalTitle}, '')`);
  const tier = sql<number>`(case
      when ${title} = ${folded} or ${original} = ${folded} then 0
      when ${title} like ${foldedPrefix} or ${original} like ${foldedPrefix} then 1
      when ${fts} or ${title} like ${foldedWordPrefix} or ${original} like ${foldedWordPrefix} then 2
      when ${title} like ${foldedContains} or ${original} like ${foldedContains} then 3
      else 4 end)`;
  const similarity = sql<number>`greatest(similarity(${title}, ${folded}), word_similarity(${folded}, ${title}))`;

  const [titleRows, personRows] = await Promise.all([
    ctx.db
      .select({ id: titles.id })
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(
        and(
          // "Coming soon" titles can be found (their page shows the release date).
          ...titleVisibility(ctx.viewer, { includeUpcoming: true }),
          // Full text (original titles too) + substring / typo-tolerant trigram matches on the folded title.
          // `%` / `<%` use pg_trgm's similarity thresholds.
          or(fts, sql`${title} like ${foldedContains}`, sql`${title} % ${folded}`, sql`${folded} <% ${title}`),
        ),
      )
      .orderBy(tier, desc(similarity), desc(titles.popularity), desc(titles.id))
      .limit(limit),
    searchPeople(ctx, q),
  ]);

  let ids = titleRows.map((r) => r.id);
  if (ids.length < limit && personRows.length) {
    const fromPeople = await listTitleIds(
      ctx,
      {
        where: [
          sql`exists (select 1 from ${titleCredits} where ${titleCredits.titleId} = ${titles.id}
            and ${inArray(titleCredits.personId, personRows.slice(0, PEOPLE_FOR_TITLES).map((p) => p.id))})`,
          ids.length ? notInArray(titles.id, ids) : undefined,
        ],
        keys: POPULARITY_KEYS,
      },
      { limit: limit - ids.length },
    );
    ids = [...ids, ...fromPeople.ids];
  }

  const [results, genreNames] = await Promise.all([cardsInOrder(ctx, ids), matchingGenreNames(ctx, q)]);
  return {
    results,
    people: personRows.map((p) => ({ id: p.id, name: p.name, profileImage: p.profileImage })),
    suggestions: suggestionsFor(q, genreNames, results.map((r) => r.title)),
  };
}

/**
 * People whose name matches (accent/case-insensitive substring, or typo-tolerant trigram), only if they appear in
 * a title the viewer may see. Served by the `people_name_folded_trgm_idx` expression index.
 */
async function searchPeople(ctx: CatalogContext, q: NormalizedQuery) {
  const escaped = escapeLike(q.text);
  const folded = searchFold(sql`${q.text}`);
  const name = searchFold(people.name);
  const visibleCredit = sql`exists (
    select 1 from ${titleCredits}
    inner join ${titles} on ${titles.id} = ${titleCredits.titleId}
    inner join ${libraries} on ${libraries.id} = ${titles.libraryId}
    where ${titleCredits.personId} = ${people.id} and ${and(...titleVisibility(ctx.viewer))})`;
  return ctx.db
    .select({ id: people.id, name: people.name, profileImage: people.profileKey })
    .from(people)
    .where(
      and(
        or(sql`${name} like ${searchFold(sql`${`%${escaped}%`}`)}`, sql`${name} % ${folded}`, sql`${folded} <% ${name}`),
        visibleCredit,
      ),
    )
    .orderBy(
      sql`(case when ${name} = ${folded} then 0
        when ${name} like ${searchFold(sql`${`${escaped}%`}`)} then 1
        when ${name} like ${searchFold(sql`${`% ${escaped}%`}`)} then 2
        else 3 end)`,
      desc(sql`greatest(similarity(${name}, ${folded}), word_similarity(${folded}, ${name}))`),
      people.name,
    )
    .limit(PEOPLE_LIMIT);
}

/** Genres whose name has a word starting with the last token and that have a title the viewer may see. */
async function matchingGenreNames(ctx: CatalogContext, q: NormalizedQuery): Promise<string[]> {
  const last = q.tokens[q.tokens.length - 1];
  if (!last) return [];
  const prefix = `${escapeLike(last)}%`;
  const rows = await ctx.db
    .select({ name: genres.name })
    .from(genres)
    .where(
      and(
        or(sql`${genres.name} ilike ${prefix}`, sql`${genres.name} ilike ${`% ${prefix}`}`),
        sql`exists (
          select 1 from ${titleGenres}
          inner join ${titles} on ${titles.id} = ${titleGenres.titleId}
          inner join ${libraries} on ${libraries.id} = ${titles.libraryId}
          where ${titleGenres.genreId} = ${genres.id} and ${and(...titleVisibility(ctx.viewer))})`,
      ),
    )
    .orderBy(genres.name)
    .limit(SUGGESTIONS_LIMIT);
  return rows.map((r) => r.name);
}

/**
 * Completions for the last (partially typed) token: matching genre names first, then words of the found
 * titles, e.g. "bre" → "Breaking".
 */
export function suggestionsFor(q: NormalizedQuery, genreNames: string[], resultTitles: string[]): string[] {
  const lastToken = q.tokens[q.tokens.length - 1];
  if (!lastToken) return [];
  const last = foldText(lastToken);
  const out = new Map<string, string>();
  const add = (s: string) => {
    const key = s.toLowerCase();
    if (!out.has(key) && out.size < SUGGESTIONS_LIMIT) out.set(key, s);
  };
  for (const g of genreNames) {
    const name = foldText(g);
    if (name.startsWith(last) || name.includes(` ${last}`)) add(g);
  }
  for (const title of resultTitles) {
    for (const word of title.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) ?? []) {
      const w = foldText(word);
      if (w.length > last.length && w.startsWith(last)) add(word);
    }
  }
  return [...out.values()];
}

/** Empty query: the most popular titles and the biggest genres as suggestions. */
async function emptySearch(ctx: CatalogContext, limit: number): Promise<SearchResponse> {
  const [page, genreCounts] = await Promise.all([listTitleIds(ctx, { where: [], keys: POPULARITY_KEYS }, { limit }), visibleGenreCounts(ctx, 'all')]);
  return {
    results: await cardsInOrder(ctx, page.ids),
    people: [],
    suggestions: genreCounts.slice(0, SUGGESTIONS_LIMIT).map((g) => g.name),
  };
}
