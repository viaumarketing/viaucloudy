import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { inject } from 'vitest';
import type { UserRole } from '@viaucloudy/contracts';
import { buildApp, type App } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';
import { createDb, type DbHandle } from '../src/db/client';
import { devices, plans, profiles, sessions, subscriptions, users } from '../src/db/schema';
import { randomToken, sha256 } from '../src/lib/crypto';
import { hashPassword } from '../src/lib/passwords';
import { settlePasswordResetWork } from '../src/modules/auth/password';
import { authThrottles } from '../src/modules/auth/throttle';
import type { InlineJobQueue } from '../src/services/jobs';

/**
 * Test helpers shared by every module's tests.
 *
 *   const t = await createTestContext();          // app + db, inline jobs
 *   afterAll(() => t.close());
 *   beforeEach(() => t.reset());                  // truncate all tables
 *   const { user, token } = await t.createUser({ role: 'user', plan: 'standard' });
 *   const res = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: t.bearer(token) });
 */

export interface TestUser {
  user: typeof users.$inferSelect;
  password: string;
  deviceId: string;
  sessionId: string;
  profileId: string;
  /** Access token with the default profile selected. */
  token: string;
  /** Access token without a profile selected. */
  accountToken: string;
}

export interface TestContext {
  app: App;
  db: DbHandle['db'];
  config: AppConfig;
  jobs: InlineJobQueue;
  reset(): Promise<void>;
  close(): Promise<void>;
  bearer(token: string): { authorization: string };
  createUser(opts?: {
    email?: string;
    password?: string;
    role?: UserRole;
    /** Grant a plan (creates it if needed). `null` = no subscription. Default 'standard'. */
    plan?: Partial<typeof plans.$inferInsert> | string | null;
    profile?: Partial<typeof profiles.$inferInsert>;
  }): Promise<TestUser>;
  createPlan(values?: Partial<typeof plans.$inferInsert>): Promise<typeof plans.$inferSelect>;
}

let counter = 0;

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dir = mkdtempSync(path.join(tmpdir(), 'viaucloudy-test-'));
  return loadConfig(
    {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: inject('databaseUrl'),
      CONFIG_DIR: path.join(dir, 'config'),
      TRANSCODE_DIR: path.join(dir, 'transcode'),
      MEDIA_ROOTS: path.join(dir, 'media'),
      PUBLIC_URL: 'http://localhost:8080',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
      JOBS_ENABLED: 'false',
    },
    overrides,
  );
}

export async function createTestContext(opts: { config?: Partial<AppConfig> } = {}): Promise<TestContext> {
  const config = testConfig(opts.config);
  const dbHandle = createDb(config.databaseUrl, { max: 5 });
  const app = await buildApp({ config, db: dbHandle, jobs: 'inline', logger: false });
  await app.ready();
  const db = dbHandle.db;
  const jobs = app.services.jobs as InlineJobQueue;

  const createPlan: TestContext['createPlan'] = async (values = {}) => {
    const slug = values.slug ?? `plan-${++counter}-${randomToken(4).toLowerCase()}`;
    const [plan] = await db
      .insert(plans)
      .values({ name: values.name ?? slug, slug, maxStreams: 2, maxProfiles: 5, maxQuality: '1080p', ...values })
      .returning();
    return plan!;
  };

  const ctx: TestContext = {
    app,
    db,
    config,
    jobs,
    async reset() {
      // Detached work of an earlier test (password-reset mails) must not race the truncation below.
      await settlePasswordResetWork(app);
      const rows = await db.execute<{ tablename: string }>(
        sql`select tablename from pg_tables where schemaname = 'public'`,
      );
      const tables = rows.rows.map((r) => `"${r.tablename}"`).join(', ');
      if (tables) await db.execute(sql.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`));
      app.services.entitlements.invalidate();
      app.invalidateSessionCache();
      authThrottles(app).clear();
      await app.services.settings.load();
    },
    async close() {
      await app.close();
      await dbHandle.close();
    },
    bearer: (token) => ({ authorization: `Bearer ${token}` }),
    createPlan,
    async createUser(o = {}) {
      const n = ++counter;
      const email = (o.email ?? `user${n}-${randomToken(4).toLowerCase()}@example.com`).toLowerCase();
      const password = o.password ?? 'correct horse battery';
      const [user] = await db
        .insert(users)
        .values({ email, passwordHash: await hashPassword(password), role: o.role ?? 'user', displayName: `User ${n}` })
        .returning();
      const [device] = await db.insert(devices).values({ userId: user!.id, name: 'Test device', platform: 'web' }).returning();
      const [profile] = await db
        .insert(profiles)
        .values({ userId: user!.id, name: `Profile ${n}`, ...o.profile })
        .returning();
      const [session] = await db
        .insert(sessions)
        .values({
          userId: user!.id,
          deviceId: device!.id,
          profileId: profile!.id,
          refreshTokenHash: sha256(randomToken()),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .returning();

      const planOpt = o.plan === undefined ? 'standard' : o.plan;
      if (planOpt !== null) {
        const plan =
          typeof planOpt === 'string'
            ? ((await db.query.plans.findFirst({ where: (p, { eq }) => eq(p.slug, planOpt) })) ??
              (await createPlan({ slug: planOpt, name: planOpt })))
            : await createPlan(planOpt);
        await db.insert(subscriptions).values({ userId: user!.id, planId: plan.id, provider: 'manual', status: 'active' });
      }

      const base = { sub: user!.id, role: user!.role, sid: session!.id, did: device!.id };
      return {
        user: user!,
        password,
        deviceId: device!.id,
        sessionId: session!.id,
        profileId: profile!.id,
        token: await app.services.tokens.signAccess({ ...base, pid: profile!.id }),
        accountToken: await app.services.tokens.signAccess({ ...base, pid: null }),
      };
    },
  };
  return ctx;
}
