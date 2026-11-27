import { randomBytes } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { PgBossJobQueue } from './jobs';

/** Logger stub that records warnings (FastifyBaseLogger is pino's interface). */
function recordingLogger() {
  const warnings: Array<{ obj: unknown; msg?: string }> = [];
  const noop = () => {};
  const log = {
    level: 'silent',
    fatal: noop,
    error: noop,
    info: noop,
    debug: noop,
    trace: noop,
    silent: noop,
    warn: (obj: unknown, msg?: string) => warnings.push({ obj, msg }),
    child: () => log,
  };
  return { log: log as unknown as FastifyBaseLogger, warnings };
}

async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Real pg-boss against the test database, in a schema of its own (dropped afterwards). */
describe('PgBossJobQueue (pg-boss)', () => {
  const databaseUrl = inject('databaseUrl');
  const schema = `pgboss_jobs_test_${randomBytes(3).toString('hex')}`;
  const sqlClient = new pg.Client({ connectionString: databaseUrl });
  const queues: PgBossJobQueue[] = [];

  const newQueue = () => {
    const rec = recordingLogger();
    const queue = new PgBossJobQueue(databaseUrl, rec.log, { schema, pollingIntervalSeconds: 0.5 });
    queues.push(queue);
    return { queue, warnings: rec.warnings };
  };
  const policyOf = async (name: string) =>
    (await sqlClient.query<{ policy: string }>(`select policy from ${schema}.queue where name = $1`, [name])).rows[0]?.policy;
  const waitingJobs = async (name: string) =>
    (await sqlClient.query<{ singleton_key: string | null }>(`select singleton_key from ${schema}.job where name = $1 and state < 'active'`, [name])).rows;

  beforeAll(async () => {
    await sqlClient.connect();
  });
  afterEach(async () => {
    for (const q of queues.splice(0)) await q.stop();
  });
  afterAll(async () => {
    await sqlClient.query(`drop schema if exists ${schema} cascade`);
    await sqlClient.end();
  });

  it('collapses duplicate keyed jobs while one is waiting, and never collapses keyless jobs', async () => {
    const { queue } = newQueue();
    await queue.start();

    const first = await queue.enqueue('test.keyed', { titleId: 'a' }, { singletonKey: 'a' });
    expect(first).toEqual(expect.any(String));
    expect(await queue.enqueue('test.keyed', { titleId: 'a' }, { singletonKey: 'a' })).toBeNull();
    expect(await queue.enqueue('test.keyed', { titleId: 'a', force: true }, { singletonKey: 'a' })).toBeNull();
    expect(await queue.enqueue('test.keyed', { titleId: 'b' }, { singletonKey: 'b' })).toEqual(expect.any(String));
    // Keyless jobs on the same queue are independent.
    expect(await queue.enqueue('test.keyed', { n: 1 })).toEqual(expect.any(String));
    expect(await queue.enqueue('test.keyed', { n: 2 })).toEqual(expect.any(String));

    expect(await policyOf('test.keyed')).toBe('stately');
    const keys = (await waitingJobs('test.keyed')).map((j) => j.singleton_key);
    expect(keys.filter((k) => k === 'a')).toHaveLength(1);
    expect(keys).toHaveLength(4);
  });

  it('runs one follow-up for a key enqueued while its job runs, never two at once', async () => {
    const { queue } = newQueue();
    const calls: Array<{ n: number }> = [];
    let running = 0;
    let maxRunning = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await queue.register<{ n: number }>(
      'test.running',
      async (data) => {
        calls.push(data);
        running++;
        maxRunning = Math.max(maxRunning, running);
        if (calls.length === 1) await gate;
        running--;
      },
      { concurrency: 2 },
    );
    await queue.start();

    expect(await queue.enqueue('test.running', { n: 1 }, { singletonKey: 'lib-1' })).not.toBeNull();
    await waitFor(() => calls.length === 1);
    // The first job is running: one follow-up is accepted, further duplicates collapse onto it.
    expect(await queue.enqueue('test.running', { n: 2 }, { singletonKey: 'lib-1' })).not.toBeNull();
    expect(await queue.enqueue('test.running', { n: 3 }, { singletonKey: 'lib-1' })).toBeNull();
    // The follow-up waits for the running job (stately: one active job per key), even with spare concurrency.
    await new Promise((r) => setTimeout(r, 1_500));
    expect(calls).toHaveLength(1);

    release();
    await waitFor(() => calls.length === 2 && running === 0);
    expect(calls.map((c) => c.n)).toEqual([1, 2]);
    expect(maxRunning).toBe(1);
  });

  it('keeps cron queues on the standard policy (schedule after register)', async () => {
    const { queue } = newQueue();
    await queue.register('test.cron', async () => {});
    await queue.schedule('test.cron', '41 3 * * *');
    await queue.start();
    expect(await policyOf('test.cron')).toBe('standard');
    const [row] = (await sqlClient.query(`select cron from ${schema}.schedule where name = $1`, ['test.cron'])).rows;
    expect(row).toMatchObject({ cron: '41 3 * * *' });
  });

  it('keeps cron queues standard when register() runs after start() (and the worker still gets jobs)', async () => {
    const { queue } = newQueue();
    await queue.start();
    const seen: unknown[] = [];
    // Once started, register() creates the queue at once — before schedule() says it is a cron queue.
    await queue.register('test.late-cron', async (data) => {
      seen.push(data);
    });
    await queue.schedule('test.late-cron', '17 4 * * *');
    expect(await policyOf('test.late-cron')).toBe('standard');
    expect(queue.policyOf('test.late-cron')).toBe('standard');

    expect(await queue.enqueue('test.late-cron', { manual: true })).toEqual(expect.any(String));
    await waitFor(() => seen.length === 1);
    expect(seen).toEqual([{ manual: true }]);
    const [row] = (await sqlClient.query(`select cron from ${schema}.schedule where name = $1`, ['test.late-cron'])).rows;
    expect(row).toMatchObject({ cron: '17 4 * * *' });
  });

  it('recreates a keyed queue an older release created as standard, keeping its waiting jobs', async () => {
    // What earlier releases did: createQueue() without a policy — duplicate keys are all accepted.
    const legacy = new PgBoss({ connectionString: databaseUrl, schema });
    legacy.on('error', () => {});
    await legacy.start();
    await legacy.createQueue('test.legacy');
    expect(await legacy.send('test.legacy', { titleId: 'x' }, { singletonKey: 'x' })).not.toBeNull();
    expect(await legacy.send('test.legacy', { titleId: 'x' }, { singletonKey: 'x' })).not.toBeNull();
    expect(await legacy.send('test.legacy', { titleId: 'y' }, { singletonKey: 'y' })).not.toBeNull();
    await legacy.stop({ graceful: false });
    expect(await policyOf('test.legacy')).toBe('standard');

    const { queue, warnings } = newQueue();
    await queue.start();
    expect(await queue.enqueue('test.legacy', { titleId: 'x' }, { singletonKey: 'x' })).toBeNull();

    expect(await policyOf('test.legacy')).toBe('stately');
    expect((await waitingJobs('test.legacy')).map((j) => j.singleton_key).sort()).toEqual(['x', 'y']);
    expect(warnings).toContainEqual(
      expect.objectContaining({ obj: expect.objectContaining({ queue: 'test.legacy', from: 'standard', to: 'stately', waiting: 3, requeued: 2 }) }),
    );
  });
});
