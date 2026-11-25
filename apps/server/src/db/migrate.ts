import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Db } from './client';

/**
 * Applies SQL migrations from apps/server/drizzle. In the production bundle the folder is copied next to
 * dist/ (see tsup.config.ts + Dockerfile), so resolve relative to this file at runtime.
 */
export async function runMigrations(db: Db): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, '../drizzle'), path.resolve(here, '../../drizzle')];
  const { existsSync } = await import('node:fs');
  const migrationsFolder = candidates.find((p) => existsSync(path.join(p, 'meta/_journal.json')));
  if (!migrationsFolder) throw new Error(`Migrations folder not found (looked in ${candidates.join(', ')})`);
  await migrate(db, { migrationsFolder });
}
