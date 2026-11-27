import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { PgBossJobQueue } from '../../services/jobs';
import { METADATA_REFRESH_JOB } from '../library/scanner';
import { METADATA_JOBS, MetadataModuleService, refreshJobKey } from './service';
import { createLibrary, createTitle } from './test-support';

/**
 * Refresh jobs on the real (deduplicating, `stately`) pg-boss queue: no worker is registered, so every job stays
 * waiting and the test sees exactly what was queued.
 */
describe('metadata: refresh job keys on the pg-boss queue', () => {
  const databaseUrl = inject('databaseUrl');
  const schema = `pgboss_metadata_test_${randomBytes(3).toString('hex')}`;
  const sqlClient = new pg.Client({ connectionString: databaseUrl });
  let t: TestContext;
  let queue: PgBossJobQueue;
  let service: MetadataModuleService;

  const waiting = async () =>
    (
      await sqlClient.query<{ key: string; data: { titleId: string; force?: boolean } }>(
        `select singleton_key as key, data from ${schema}.job where name = $1 and state < 'active' order by singleton_key`,
        [METADATA_JOBS.refreshTitle],
      )
    ).rows;

  beforeAll(async () => {
    t = await createTestContext();
    await sqlClient.connect();
    queue = new PgBossJobQueue(databaseUrl, t.app.log, { schema });
    await queue.start();
    service = new MetadataModuleService({
      db: t.db,
      settings: t.app.services.settings,
      jobs: queue,
      configDir: t.config.configDir,
      serverSecret: t.config.jwtSecret,
      log: t.app.log,
    });
  });
  afterAll(async () => {
    await queue.stop();
    await sqlClient.query(`drop schema if exists ${schema} cascade`);
    await sqlClient.end();
    await t.close();
  });
  beforeEach(async () => {
    await t.reset();
    await sqlClient.query(`delete from ${schema}.job where name = $1`, [METADATA_JOBS.refreshTitle]).catch(() => undefined);
  });

  it('keys plain refreshes by title id and forced ones separately', () => {
    expect(refreshJobKey('t1')).toBe('t1');
    expect(refreshJobKey('t1', false)).toBe('t1');
    expect(refreshJobKey('t1', true)).toBe('t1:force');
  });

  it('queues a forced refresh-all even while a plain refresh of the same title is waiting', async () => {
    const lib = await createLibrary(t);
    const a = await createTitle(t, { libraryId: lib.id, title: 'Alpha' });
    const b = await createTitle(t, { libraryId: lib.id, title: 'Bravo' });
    // A scan queued a plain refresh of Alpha that has not run yet (same queue, same key the scanner uses).
    expect(await queue.enqueue(METADATA_REFRESH_JOB, { titleId: a.id }, { singletonKey: a.id })).toEqual(expect.any(String));

    expect(await service.refreshAll({ force: true })).toBe(2);
    expect(await waiting()).toEqual(
      [
        { key: a.id, data: { titleId: a.id } },
        { key: `${a.id}:force`, data: { titleId: a.id, force: true } },
        { key: `${b.id}:force`, data: { titleId: b.id, force: true } },
      ].sort((x, y) => x.key.localeCompare(y.key)),
    );

    // Each kind still collapses onto its waiting job: no second forced job, no second plain one for Alpha.
    await service.refreshAll({ force: true });
    await service.refreshAll();
    const keys = (await waiting()).map((j) => j.key);
    expect(keys.sort()).toEqual([a.id, `${a.id}:force`, b.id, `${b.id}:force`].sort());
    expect((await waiting()).find((j) => j.key === b.id)!.data).toEqual({ titleId: b.id, force: false });
  });
});
