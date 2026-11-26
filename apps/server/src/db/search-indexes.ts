import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { searchFold } from './schema/_fold';

/**
 * Accent/case-folded trigram indexes used by catalog search (`searchFold(title)` / `searchFold(name)` with
 * gin_trgm_ops). drizzle-kit mis-serialises these expressions (quotes them as one identifier), so they are not
 * declared in the Drizzle schema. Instead:
 *  - production: `drizzle/0002_search_fold_indexes.sql` (a custom migration) creates them;
 *  - tests: global setup runs `searchIndexStatements()` after `drizzle-kit push`;
 *  - `search-indexes.test.ts` fails if the migration file and `searchFold()` ever drift apart (Postgres only uses an
 *    expression index when the query's expression is identical), and checks the planner actually uses them.
 * When `searchFold()` changes, add a new custom migration that drops and recreates both indexes.
 */
const dialect = new PgDialect();

const INDEXES = [
  { name: 'titles_title_folded_trgm_idx', table: 'titles', column: 'title' },
  { name: 'people_name_folded_trgm_idx', table: 'people', column: 'name' },
] as const;

export const SEARCH_INDEX_NAMES = INDEXES.map((i) => i.name);

/** `CREATE INDEX IF NOT EXISTS …` statements, rendered from the same `searchFold()` the queries use. */
export function searchIndexStatements(): string[] {
  return INDEXES.map(({ name, table, column }) => {
    const expr = dialect.sqlToQuery(searchFold(sql`${sql.identifier(column)}`)).sql;
    return `CREATE INDEX IF NOT EXISTS "${name}" ON "${table}" USING gin ((${expr}) gin_trgm_ops);`;
  });
}

/** The custom migration file's body (statements joined with drizzle's statement breakpoint). */
export function searchIndexMigrationSql(): string {
  return searchIndexStatements().join('\n--> statement-breakpoint\n') + '\n';
}
