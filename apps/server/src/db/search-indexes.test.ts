import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../test/helpers';
import { people, titles } from './schema';
import { searchFold } from './schema/_fold';
import { SEARCH_INDEX_NAMES, searchIndexMigrationSql } from './search-indexes';

const MIGRATION = path.resolve(__dirname, '../../drizzle/0002_search_fold_indexes.sql');

describe('search fold indexes', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(async () => {
    await t.close();
  });

  it('the custom migration matches searchFold() exactly', () => {
    expect(readFileSync(MIGRATION, 'utf8')).toBe(searchIndexMigrationSql());
  });

  it('the migration is registered in the drizzle journal', () => {
    const journal = JSON.parse(readFileSync(path.resolve(__dirname, '../../drizzle/meta/_journal.json'), 'utf8'));
    expect(journal.entries.map((e: { tag: string }) => e.tag)).toContain('0002_search_fold_indexes');
  });

  it('exist in the test database', async () => {
    const { rows } = await t.db.execute<{ indexname: string }>(
      sql`select indexname from pg_indexes where indexname in (${sql.join(SEARCH_INDEX_NAMES.map((n) => sql`${n}`), sql`, `)})`,
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual([...SEARCH_INDEX_NAMES].sort());
  });

  it('are used by the planner for the queries catalog search issues', async () => {
    await t.db.transaction(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const plan = async (q: ReturnType<typeof sql>) =>
        (await tx.execute<{ 'QUERY PLAN': string }>(sql`explain ${q}`)).rows.map((r) => r['QUERY PLAN']).join('\n');
      const titlePlan = await plan(
        sql`select id from ${titles} where ${searchFold(titles.title)} like ${searchFold(sql`${'%pokemon%'}`)}`,
      );
      expect(titlePlan).toContain('titles_title_folded_trgm_idx');
      const peoplePlan = await plan(
        sql`select id from ${people} where ${searchFold(people.name)} like ${searchFold(sql`${'%zoe%'}`)}`,
      );
      expect(peoplePlan).toContain('people_name_folded_trgm_idx');
    });
  });
});
