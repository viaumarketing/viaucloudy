import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Accent- and case-insensitive form of a text value for search ("Pokémon" → "pokemon", "Straße" → "strasse",
 * "Ocean’s" → "ocean's"). Pure SQL built from IMMUTABLE functions (lower / translate / replace), so it can back an
 * expression index: `titles_title_folded_trgm_idx` (src/db/search-indexes.ts) indexes `searchFold(title)` and the catalog
 * search compares against the very same expression. The query side must use this helper too — Postgres only uses
 * an expression index when the expression is identical.
 *
 * `unaccent` is deliberately not used: it is an extra extension and only STABLE (not indexable without a wrapper).
 */

/** Characters folded 1:1 (after lower()); upper-case variants are listed too so a "C"-ctype database folds them. */
const FOLD_GROUPS: Array<[from: string, to: string]> = [
  ['àáâãäåāăąǎÀÁÂÃÄÅĀĂĄǍ', 'a'],
  ['çćĉċčÇĆĈĊČ', 'c'],
  ['ďđĎĐ', 'd'],
  ['èéêëēĕėęěÈÉÊËĒĔĖĘĚ', 'e'],
  ['ĝğġģĜĞĠĢ', 'g'],
  ['ĥħĤĦ', 'h'],
  ['ìíîïĩīĭįıÌÍÎÏĨĪĬĮİ', 'i'],
  ['ĵĴ', 'j'],
  ['ķĶ', 'k'],
  ['ĺļľŀłĹĻĽĿŁ', 'l'],
  ['ñńņňÑŃŅŇ', 'n'],
  ['òóôõöøōŏőǒÒÓÔÕÖØŌŎŐǑ', 'o'],
  ['ŕŗřŔŖŘ', 'r'],
  ['śŝşšșŚŜŞŠȘ', 's'],
  ['ţťŧțŢŤŦȚ', 't'],
  ['ùúûüũūŭůűųǔÙÚÛÜŨŪŬŮŰŲǓ', 'u'],
  ['ŵŴ', 'w'],
  ['ýÿŷÝŸŶ', 'y'],
  ['źżžŹŻŽ', 'z'],
  // Expanded below by replace(): normalise the capitals first.
  ['ÆŒẞ', 'æœß'],
  // Typographic punctuation → ASCII.
  ['’‘ʼ', "'"],
  ['“”„', '"'],
  ['‐‑‒–—―', '-'],
];

/** Combining diacritical marks (U+0300–U+036F): listed in `from` without a `to` → translate() removes them (NFD text). */
const COMBINING_MARKS = Array.from({ length: 0x70 }, (_, i) => String.fromCodePoint(0x300 + i)).join('');

const FOLD_FROM = FOLD_GROUPS.map(([from]) => from).join('') + COMBINING_MARKS;
const FOLD_TO = FOLD_GROUPS.map(([from, to]) => (to.length === 1 ? to.repeat([...from].length) : to)).join('');

if ([...FOLD_TO].length !== [...FOLD_FROM].length - [...COMBINING_MARKS].length) {
  throw new Error('searchFold: FOLD_GROUPS from/to lengths do not match');
}

/** SQL string literal (server-defined constants only — never user input). */
const literal = (s: string): SQL => sql.raw(`'${s.replace(/'/g, "''")}'`);

/** The folded form of `value` (a column or any text expression). */
export const searchFold = (value: SQL | AnyColumn): SQL<string> =>
  sql<string>`replace(replace(replace(translate(lower(${value}), ${literal(FOLD_FROM)}, ${literal(FOLD_TO)}), 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe')`;
