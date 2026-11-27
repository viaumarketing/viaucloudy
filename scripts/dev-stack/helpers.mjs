#!/usr/bin/env node
/**
 * Small helpers for scripts/dev-stack.sh that need Node rather than psql (which a Docker-only Postgres setup may
 * not have). Uses the `pg` package installed for apps/server.
 *
 *   helpers.mjs pg-ping <url>                exit 0 when Postgres answers
 *   helpers.mjs ensure-db <admin-url> <name> create the database when missing; prints "created" or "exists"
 *   helpers.mjs drop-db <admin-url> <name>   drop the database (WITH FORCE)
 *   helpers.mjs needs-seed <url> [config-dir] [media-dir]
 *                                            exit 0 (+ prints why) when the database has no accounts, or holds
 *                                            demo data whose seed never completed (no `demo.seed` audit entry) or
 *                                            whose artwork (config-dir/images) or sample media files are missing;
 *                                            exit 1 when no seed is needed, 2 on errors
 *   helpers.mjs next-dev-lock <web-dir> [dist-dir]  prints "<pid> <url>" when a live `next dev` holds the project's lock
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'apps/server/package.json'));

const DB_NAME = /^[a-z0-9_]+$/;

async function withClient(url, fn) {
  const pg = require('pg');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const adminUrl = (base) => {
  const u = new URL(base);
  if (u.pathname === '' || u.pathname === '/') u.pathname = '/postgres';
  return u.toString();
};

const commands = {
  async 'pg-ping'(url) {
    await withClient(url, (c) => c.query('select 1'));
  },
  async 'ensure-db'(base, name) {
    if (!DB_NAME.test(name)) throw new Error(`invalid database name ${name}`);
    await withClient(adminUrl(base), async (c) => {
      const { rowCount } = await c.query('select 1 from pg_database where datname = $1', [name]);
      if (rowCount) return console.log('exists');
      await c.query(`create database "${name}"`);
      console.log('created');
    });
  },
  async 'drop-db'(base, name) {
    if (!DB_NAME.test(name)) throw new Error(`invalid database name ${name}`);
    await withClient(adminUrl(base), (c) => c.query(`drop database if exists "${name}" with (force)`));
  },
  async 'needs-seed'(url, configDir, mediaDir) {
    const reason = await withClient(url, (c) => seedReason(c, configDir, mediaDir));
    if (reason) console.log(reason);
    else process.exitCode = 1;
  },
  async 'next-dev-lock'(webDir, distDir = '.next') {
    let info;
    try {
      info = JSON.parse(readFileSync(path.join(webDir, distDir, 'dev/lock'), 'utf8'));
    } catch {
      return;
    }
    if (!info?.pid) return;
    try {
      process.kill(info.pid, 0);
    } catch {
      return; // stale lock: the process is gone
    }
    console.log(`${info.pid} ${info.appUrl ?? ''}`);
  },
};

/** Every demo image key the database refers to (the seed's artwork keys start with `demo_`). */
const DEMO_IMAGE_KEYS = `
  select k from (
    select unnest(array[poster_key, backdrop_key, thumb_key, logo_key]) as k from titles
    union all select profile_key from people
    union all select poster_key from seasons
    union all select still_key from episodes
    union all select unnest(array[poster_key, backdrop_key]) from collections
  ) keys where k like 'demo\\_%'`;

/** Same layout as the server's image store: CONFIG_DIR/images/<first two hash chars>/<key>.<ext>. */
const imageExists = (configDir, key) => {
  const hash = key.slice(key.indexOf('_') + 1);
  return ['jpg', 'png', 'webp'].some((ext) => existsSync(path.join(configDir, 'images', hash.slice(0, 2), `${key}.${ext}`)));
};

/** Why this database needs a (repair) seed, or null. */
async function seedReason(c, configDir, mediaDir) {
  const { rows } = await c.query("select to_regclass('public.users') is not null as ok");
  if (!rows[0].ok) return 'empty database';
  const users = Number((await c.query('select count(*)::int as n from users')).rows[0].n);
  if (users === 0) return 'empty database';
  const demo = await c.query("select 1 from users where email = 'owner@viaucloudy.test'");
  if (!demo.rowCount) return null; // somebody else's data: never seed over it automatically
  const done = await c.query("select 1 from audit_log where action = 'demo.seed' limit 1");
  if (done.rowCount === 0) return 'a previous demo seed did not finish';
  if (configDir) {
    const keys = (await c.query(DEMO_IMAGE_KEYS)).rows.map((r) => r.k);
    const missing = keys.filter((k) => !imageExists(configDir, k)).length;
    if (missing) return `${missing} of ${keys.length} demo images are missing from ${configDir}/images`;
  }
  if (mediaDir) {
    const prefix = `${path.resolve(mediaDir)}${path.sep}`;
    const files = (await c.query('select path from media_files where not is_missing and starts_with(path, $1)', [prefix])).rows;
    const missing = files.filter((f) => !existsSync(f.path)).length;
    if (missing) return `${missing} of ${files.length} demo media files are missing from ${mediaDir}`;
  }
  return null;
}

const [cmd, ...args] = process.argv.slice(2);
const fn = commands[cmd];
if (!fn) {
  console.error(`usage: helpers.mjs ${Object.keys(commands).join('|')} …`);
  process.exit(2);
}
fn(...args).catch((err) => {
  if (cmd !== 'pg-ping') console.error(err.message ?? err);
  process.exit(cmd === 'needs-seed' ? 2 : 1);
});
