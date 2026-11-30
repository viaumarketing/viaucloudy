import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { searchIndexStatements } from '../../src/db/search-indexes';

/**
 * Creates a throw-away database for this test run (so parallel runs never collide), enables extensions and
 * pushes the current Drizzle schema with drizzle-kit. Requires a reachable Postgres:
 *   TEST_DATABASE_ADMIN_URL (default postgres://postgres:postgres@localhost:5432/postgres)
 */
const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  // Temp dirs the tests create through os.tmpdir() (config, transcode and media dirs, sample videos) go into one
  // folder per run, removed at the end. The test workers start after this and inherit TMPDIR.
  const tmpRoot = mkdtempSync(path.join(tmpdir(), 'viaucloudy-testrun-'));
  process.env.TMPDIR = tmpRoot;

  const dbName = `viaucloudy_test_${process.pid}_${randomBytes(3).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${dbName}`;
  const databaseUrl = url.toString();

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
  await client.end();

  const serverRoot = path.resolve(__dirname, '../..');
  execFileSync('pnpm', ['exec', 'drizzle-kit', 'push', '--force'], {
    cwd: serverRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  // Expression indexes drizzle-kit can't express (production creates them in drizzle/0002_search_fold_indexes.sql).
  const indexClient = new pg.Client({ connectionString: databaseUrl });
  await indexClient.connect();
  for (const statement of searchIndexStatements()) await indexClient.query(statement);
  await indexClient.end();

  project.provide('databaseUrl', databaseUrl);

  return async () => {
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
    rmSync(tmpRoot, { recursive: true, force: true });
  };
}
