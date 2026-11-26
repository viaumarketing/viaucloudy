import { sql, eq } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminActiveSession, AdminAuditPage, AdminJobQueue } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { buildApp } from '../../app';
import { createDb } from '../../db/client';
import { auditLog, playbackSessions } from '../../db/schema';
import { PgBossJobQueue } from '../../services/jobs';
import { pgBossQueueOverview, PGBOSS_SCHEMA } from './operations';
import { requester, seedLibrary, seedMovie, seedPlayback, seedShow } from './test-support';

describe('admin sessions, audit log and jobs', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null, email: 'owner@example.com' });
    admin = await t.createUser({ role: 'admin', plan: null, email: 'admin@example.com' });
  });

  describe('playback sessions', () => {
    it('lists active streams and lets an admin stop one', async () => {
      const viewer = await t.createUser({ email: 'viewer@example.com' });
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, lib, { title: 'Dark' }, { seasons: [1] });
      const movies = await seedLibrary(t, 'movies');
      const movie = await seedMovie(t, movies, { title: 'Heat' });
      const s1 = await seedPlayback(t, viewer, show.files[0]!, { method: 'transcode', positionMs: 42_000, ip: '10.0.0.7' });
      await seedPlayback(t, viewer, movie.files[0]!, { endedAt: new Date(), state: 'ended' });

      const res = await req('GET', '/admin/sessions', admin.token);
      expect(res.statusCode).toBe(200);
      const list = res.json<AdminActiveSession[]>();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: s1.id,
        userEmail: 'viewer@example.com',
        titleName: 'Dark',
        episodeLabel: 'S1:E1 · Episode 1',
        method: 'transcode',
        positionMs: 42_000,
        ip: '10.0.0.7',
        deviceName: 'Test device',
      });

      const stop = await req('DELETE', `/admin/sessions/${s1.id}`, admin.token);
      expect(stop.statusCode).toBe(200);
      const [row] = await t.db.select().from(playbackSessions).where(eq(playbackSessions.id, s1.id));
      expect(row).toMatchObject({ state: 'ended', endReason: 'killed_by_admin' });
      expect((await req('GET', '/admin/sessions', admin.token)).json()).toEqual([]);
      // Already ended / unknown → 404.
      expect((await req('DELETE', `/admin/sessions/${s1.id}`, admin.token)).statusCode).toBe(404);
      expect((await req('DELETE', '/admin/sessions/00000000-0000-4000-8000-000000000000', admin.token)).statusCode).toBe(404);

      const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'admin.session.stop'));
      expect(entry).toMatchObject({ actorUserId: admin.user.id, targetId: s1.id });
    });
  });

  describe('GET /admin/audit', () => {
    it('pages newest first with actor details and filters by action prefix, actor and target', async () => {
      const audit = t.app.services.audit;
      await audit.record({ actorUserId: owner.user.id, action: 'admin.user.update', targetType: 'user', targetId: 'u1', meta: { a: 1 } });
      await audit.record({ actorUserId: admin.user.id, action: 'admin.user.delete', targetType: 'user', targetId: 'u2' });
      await audit.record({ actorUserId: admin.user.id, action: 'admin.users', targetType: 'user', targetId: 'u3' });
      await audit.record({ action: 'user.login', ip: '1.2.3.4' });
      await t.db.insert(auditLog).values({ action: 'legacy', meta: 'not json' });

      const page = async (qs: string) => (await req('GET', `/admin/audit?${qs}`, admin.token)).json<AdminAuditPage>();
      const first = await page('limit=2');
      expect(first.items.map((e) => e.action)).toEqual(['legacy', 'user.login']);
      expect(first.items[0]!.meta).toEqual({ raw: 'not json' });
      expect(first.items[1]).toMatchObject({ actor: null, ip: '1.2.3.4' });
      const second = await page(`limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`);
      expect(second.items.map((e) => e.action)).toEqual(['admin.users', 'admin.user.delete']);
      const third = await page(`limit=2&cursor=${encodeURIComponent(second.nextCursor!)}`);
      expect(third.items.map((e) => e.action)).toEqual(['admin.user.update']);
      expect(third.nextCursor).toBeNull();
      expect(third.items[0]).toMatchObject({
        actor: { id: owner.user.id, email: 'owner@example.com' },
        targetType: 'user',
        targetId: 'u1',
        meta: { a: 1 },
      });

      // Dotted prefix: "admin.user" matches admin.user.* but not admin.users.
      expect((await page('action=admin.user')).items.map((e) => e.action)).toEqual(['admin.user.delete', 'admin.user.update']);
      expect((await page('action=admin.user.delete')).items).toHaveLength(1);
      expect((await page('action=admin.user_')).items).toHaveLength(0);
      expect((await page(`actorId=${admin.user.id}`)).items.map((e) => e.targetId)).toEqual(['u3', 'u2']);
      expect((await page('targetType=user&targetId=u1')).items.map((e) => e.action)).toEqual(['admin.user.update']);
      expect((await req('GET', '/admin/audit?actorId=nope', admin.token)).statusCode).toBe(400);
    });

    it('records admin actions with the acting account', async () => {
      const viewer = await t.createUser();
      await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { displayName: 'Renamed' });
      await req('PATCH', '/admin/settings', admin.token, { 'server.name': 'Audited' });
      await req('POST', '/admin/collections', admin.token, { name: 'Audited' });
      const actions = (await req('GET', `/admin/audit?actorId=${admin.user.id}`, owner.token)).json<AdminAuditPage>().items.map((e) => e.action);
      expect(actions).toEqual(['admin.collection.create', 'admin.settings.update', 'admin.user.update']);
    });
  });

  describe('GET /admin/jobs', () => {
    it('is empty with the in-process queue', async () => {
      const res = await req('GET', '/admin/jobs', admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });

    it('reads per-queue counts from pg-boss tables', async () => {
      const handle = createDb(t.config.databaseUrl, { max: 2 });
      const queue = new PgBossJobQueue(t.config.databaseUrl, t.app.log);
      // An app wired to pg-boss (never started: no workers run in this test).
      const app = await buildApp({ config: t.config, db: handle, jobs: queue, logger: false });
      const boss = new PgBoss({ connectionString: t.config.databaseUrl, schema: PGBOSS_SCHEMA });
      boss.on('error', () => {});
      try {
        const getJobs = async () => {
          const res = await app.inject({ method: 'GET', url: '/api/v1/admin/jobs', headers: t.bearer(admin.token) });
          expect(res.statusCode).toBe(200);
          return res.json<AdminJobQueue[]>();
        };
        // pg-boss schema not created yet → the error is swallowed.
        await t.db.execute(sql.raw(`drop schema if exists ${PGBOSS_SCHEMA} cascade`));
        expect(await getJobs()).toEqual([]);

        await boss.start();
        await boss.createQueue('library.scan');
        await boss.createQueue('metadata.refresh-title');
        await boss.send('library.scan', { libraryId: 'a' });
        await boss.send('library.scan', { libraryId: 'b' }, { startAfter: 3600 }); // deferred still counts as queued
        for (let i = 0; i < 3; i++) await boss.send('metadata.refresh-title', { i }, { retryLimit: 0 });
        const [done] = await boss.fetch('metadata.refresh-title');
        await boss.complete('metadata.refresh-title', done!.id);
        const [broken] = await boss.fetch('metadata.refresh-title');
        await boss.fail('metadata.refresh-title', broken!.id, { message: 'boom' });
        await boss.fetch('metadata.refresh-title'); // left active

        const expected = [
          { name: 'library.scan', queued: 2, active: 0, failed: 0, completed: 0, lastCompletedAt: null },
          { name: 'metadata.refresh-title', queued: 0, active: 1, failed: 1, completed: 1, lastCompletedAt: expect.any(String) },
        ];
        expect(await pgBossQueueOverview(t.db)).toEqual(expected);
        const viaRoute = await getJobs();
        expect(viaRoute).toEqual(expected);
        expect(Date.now() - new Date(viaRoute[1]!.lastCompletedAt!).getTime()).toBeLessThan(60_000);
      } finally {
        await boss.stop({ graceful: false, close: true }).catch(() => {});
        await app.close();
        await handle.close();
        await t.db.execute(sql.raw(`drop schema if exists ${PGBOSS_SCHEMA} cascade`));
      }
    });
  });
});
