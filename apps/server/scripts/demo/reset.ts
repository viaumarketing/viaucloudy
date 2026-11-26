import { inArray, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { users } from '../../src/db/schema';
import type { DemoAccount } from './catalog/accounts';

/** Tables kept by a reset: runtime settings (API keys, server name, transcoding) are configuration, not data. */
const KEEP = ['settings'];

/**
 * Wipe all application data (accounts, libraries, titles, activity, subscriptions, plans …) so the seed starts
 * from an empty server. Settings survive. Run it before building the app: the billing module re-creates the
 * default plans on start-up when the plans table is empty.
 */
export async function resetAppData(db: Db): Promise<string[]> {
  const rows = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' order by tablename`);
  const tables = rows.rows.map((r) => r.tablename).filter((t) => !KEEP.includes(t));
  // Background jobs still queued for deleted rows (pg-boss schema) are harmless: their handlers skip missing ids.
  if (tables.length) await db.execute(sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`));
  return tables;
}

/**
 * A reset may only wipe a database that is empty or holds demo data (the demo owner exists), so pointing
 * DATABASE_URL at a real server by mistake does not destroy it.
 */
export async function resetAllowed(db: Db, accounts: Pick<DemoAccount, 'email' | 'role'>[]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const owners = accounts.filter((a) => a.role === 'owner').map((a) => a.email);
  const [any] = await db.select({ id: users.id }).from(users).limit(1);
  if (!any) return { ok: true };
  if (owners.length) {
    const [demo] = await db.select({ id: users.id }).from(users).where(inArray(users.email, owners)).limit(1);
    if (demo) return { ok: true };
  }
  return { ok: false, reason: `it has accounts but no demo owner (${owners.join(', ') || 'none configured'}), so it is not a demo database` };
}
