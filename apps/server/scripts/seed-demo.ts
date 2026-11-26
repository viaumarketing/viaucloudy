/**
 * Seeds a ViauCloudy server with a fictional demo catalog, accounts and activity.
 *
 *   pnpm --filter @viaucloudy/server seed:demo [--reset] [--media-dir DIR] [--config-dir DIR]
 *
 * Uses DATABASE_URL (created when missing) and CONFIG_DIR like the server; point both at the server you want
 * to seed (the generated artwork is written to CONFIG_DIR/images). Sample media is generated once into the
 * media dir (default /tmp/viaucloudy-demo-media) and reused by later runs. See docs/DEMO.md.
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './demo/catalog';
import { resetAllowed, resetAppData } from './demo/reset';
import { DemoSeedError, seedDemo, type SeedDemoResult } from './demo/seed';

const DEFAULT_MEDIA_DIR = '/tmp/viaucloudy-demo-media';

const HELP = `Usage: seed-demo [--reset [--force]] [--media-dir DIR] [--config-dir DIR]

  --reset            wipe all app data (settings are kept) before seeding
  --force            with --reset: also wipe a database that holds accounts but no demo data
  --media-dir DIR    sample media cache (default $DEMO_MEDIA_DIR or ${DEFAULT_MEDIA_DIR})
  --config-dir DIR   the server's CONFIG_DIR (artwork goes to DIR/images; default $CONFIG_DIR)

Environment: DATABASE_URL, CONFIG_DIR, MEDIA_ROOTS (the media dir is added), SEED_LOG_LEVEL (default warn).`;

/**
 * Third-party credentials are never handed to the seed's app: demo content must not reach TMDB/TVDB, Stripe or a
 * mail server, whatever the caller's environment holds (settings stored in the database are not affected).
 */
const THIRD_PARTY_ENV = ['TMDB_API_KEY', 'TVDB_API_KEY', 'TVDB_PIN', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PUBLISHABLE_KEY', 'SMTP_URL'];

/** Create the target database when it does not exist yet (fresh dev stacks). */
async function ensureDatabase(url: string): Promise<boolean> {
  const probe = new pg.Client({ connectionString: url });
  try {
    await probe.connect();
    return false;
  } catch (err) {
    if ((err as { code?: string }).code !== '3D000') throw err;
  } finally {
    await probe.end().catch(() => undefined);
  }
  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new DemoSeedError(`Refusing to create database with unusual name "${name}"`);
  target.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: target.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } catch (err) {
    if ((err as { code?: string }).code === '42P04') return false; // created by a concurrent run
    throw err;
  } finally {
    await admin.end();
  }
  return true;
}

function printSummary(r: SeedDemoResult, publicUrl: string): void {
  const mb = (r.media.bytes / 1024 / 1024).toFixed(0);
  console.log('');
  console.log(`Demo catalog: ${r.titles.movies} movies, ${r.titles.shows} shows (${r.titles.episodes} episodes)`);
  console.log(`  media      ${r.media.files} files, ${mb} MB (${r.media.generated} generated, ${r.media.reused} cached)`);
  console.log(`  metadata   ${r.metadata.applied} titles applied, ${r.metadata.skipped} already seeded${r.metadata.missing.length ? `, missing: ${r.metadata.missing.join(', ')}` : ''}`);
  console.log(`  artwork    ${r.artwork.rendered} rendered, ${r.artwork.reused} reused`);
  console.log(`  activity   ${r.activity.progressItems} progress items, ${r.activity.listItems} My List entries, ${r.activity.ratings} ratings`);
  console.log(`  took       ${(r.durationMs / 1000).toFixed(1)} s`);
  console.log('');
  console.log(`Accounts (password for every account: ${DEMO_PASSWORD})   web: ${publicUrl}`);
  const rows = r.accounts.map((a) => [
    a.email,
    a.role === 'owner' ? 'owner' : (a.plan ?? 'none'),
    a.profiles.map((p) => `${p.name}${p.isKids ? ' (kids)' : ''}${p.pin ? ` (PIN ${p.pin})` : ''}`).join(', '),
    a.purpose,
  ]);
  const head = ['EMAIL', 'PLAN', 'PROFILES', 'WHAT FOR'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
  const line = (cols: string[]) => `  ${cols.map((c, i) => (i === cols.length - 1 ? c : c.padEnd(widths[i]!))).join('  ')}`;
  console.log(line(head));
  for (const row of rows) console.log(line(row));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      reset: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'media-dir': { type: 'string' },
      'config-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  // `pnpm --filter` runs scripts inside apps/server: resolve paths given on the command line against the
  // directory the command was typed in.
  const fromCaller = (p: string) => path.resolve(process.env.INIT_CWD ?? process.cwd(), p);
  const mediaDir = fromCaller(values['media-dir'] ?? process.env.DEMO_MEDIA_DIR ?? DEFAULT_MEDIA_DIR);
  const serverRoots = (process.env.MEDIA_ROOTS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const roots = [...new Set([...serverRoots, mediaDir])];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(values['config-dir'] ? { CONFIG_DIR: fromCaller(values['config-dir']) } : {}),
    MEDIA_ROOTS: roots.join(','),
    JOBS_ENABLED: 'false',
  };
  for (const key of THIRD_PARTY_ENV) delete env[key];
  // The seed signs in as each demo account: lift the per-IP login limits for this process only.
  const config = loadConfig(env, { authRateLimits: { login: 100_000, register: 100_000, passwordForgot: 1_000, deviceCode: 1_000 } });
  await mkdir(config.configDir, { recursive: true });

  if (await ensureDatabase(config.databaseUrl)) console.log(`Created database ${new URL(config.databaseUrl).pathname.slice(1)}`);
  const db = createDb(config.databaseUrl, { max: 5 });
  try {
    await runMigrations(db.db);
    if (values.reset) {
      const verdict = await resetAllowed(db.db, DEMO_ACCOUNTS);
      if (!verdict.ok && !values.force) {
        throw new DemoSeedError(`Refusing to reset ${new URL(config.databaseUrl).pathname.slice(1)}: ${verdict.reason}. Pass --force to wipe it anyway.`);
      }
      const wiped = await resetAppData(db.db);
      console.log(`Reset: wiped ${wiped.length} tables (settings kept)`);
    }
    const level = process.env.SEED_LOG_LEVEL ?? 'warn';
    const app = await buildApp({
      config,
      db,
      jobs: 'inline',
      logger: { level, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } },
    });
    try {
      await app.ready();
      console.log(`Seeding ${new URL(config.databaseUrl).pathname.slice(1)} (config dir ${config.configDir}, media ${mediaDir})`);
      const result = await seedDemo(app, { mediaDir, log: (m) => console.log(m) });
      printSummary(result, config.publicUrl);
      if (!serverRoots.some((r) => mediaDir === path.resolve(r) || mediaDir.startsWith(`${path.resolve(r)}${path.sep}`))) {
        console.log(`\nNote: start the server with ${mediaDir} in MEDIA_ROOTS (e.g. MEDIA_ROOTS=${mediaDir}) so it can play the demo media.`);
      }
    } finally {
      await app.close();
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  if (err instanceof DemoSeedError) console.error(`\nseed-demo: ${err.message}`);
  else console.error(err);
  process.exit(1);
});
