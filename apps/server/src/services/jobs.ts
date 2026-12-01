import { randomUUID } from 'node:crypto';
import { PgBoss, type QueuePolicy } from 'pg-boss';
import type { FastifyBaseLogger } from 'fastify';

export type JobHandler<T = unknown> = (data: T) => Promise<void>;

/** IANA name of the server's time zone (the `TZ` environment variable, else UTC). */
export function serverTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export interface JobOptions {
  /**
   * Deduplicate: per key, at most one job waiting and one running at a time. Enqueuing while a job with the
   * same key is already waiting is a no-op (resolves `null`); enqueuing while one is running queues exactly one
   * follow-up, which starts after the running job finished (so a change that arrived mid-run is not lost).
   * Not enforced on a queue that also has a schedule() (cron queues keep pg-boss's `standard` policy).
   */
  singletonKey?: string;
  retryLimit?: number;
  startAfterSeconds?: number;
}

/**
 * Background job queue. Production uses pg-boss (Postgres-backed, no Redis needed on the NAS).
 * Tests use InlineJobQueue, which runs handlers in-process and lets tests await completion.
 *
 * Queue names are namespaced by module, e.g. "library.scan", "metadata.refresh-title".
 */
export interface JobQueue {
  register<T>(name: string, handler: JobHandler<T>, opts?: { concurrency?: number }): Promise<void>;
  enqueue<T>(name: string, data: T, opts?: JobOptions): Promise<string | null>;
  /** Cron schedule (UTC), e.g. "*\/15 * * * *". */
  schedule<T>(name: string, cron: string, data?: T): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * pg-boss enforces `singletonKey` only through a queue policy (unique indexes per policy); the default
 * `standard` policy ignores the key entirely. Queues fed by enqueue() therefore use `stately` — per key one
 * job per state (waiting / retrying / running), which is the JobOptions.singletonKey contract — and jobs sent
 * without a key get a unique one so they never collapse onto the shared "no key" slot.
 * Cron queues (schedule()) stay `standard`: their jobs carry no key, and pg-boss already sends each cron
 * occurrence once (its own throttle slot), even with several instances.
 */
export const KEYED_QUEUE_POLICY: QueuePolicy = 'stately';
export const CRON_QUEUE_POLICY: QueuePolicy = 'standard';

/** Key of a job sent without one to a keyed-policy queue: unique, so it never collapses onto another job. */
const uniqueJobKey = (): string => `job:${randomUUID()}`;

/** Queued jobs carried over when a queue has to be recreated with another policy (a policy cannot be changed). */
const MIGRATE_MAX_JOBS = 10_000;

export interface PgBossJobQueueOptions {
  /** Postgres schema holding pg-boss's tables. Default `pgboss`; tests use their own. */
  schema?: string;
  /** How often idle workers poll (pg-boss default: 2s). */
  pollingIntervalSeconds?: number;
}

export class PgBossJobQueue implements JobQueue {
  private boss: PgBoss;
  private started = false;
  private pending: Array<() => Promise<void>> = [];
  /** Queues that receive cron jobs. Filled synchronously by schedule() so policies are known before start(). */
  private readonly cronQueues = new Set<string>();
  /** Queues created / verified by this instance, with the policy they were made with. */
  private readonly ready = new Map<string, { policy: QueuePolicy; done: Promise<void> }>();

  constructor(
    databaseUrl: string,
    private readonly log: FastifyBaseLogger,
    private readonly opts: PgBossJobQueueOptions = {},
  ) {
    this.boss = new PgBoss({ connectionString: databaseUrl, schema: opts.schema ?? 'pgboss' });
    this.boss.on('error', (err: unknown) => this.log.error({ err }, 'pg-boss error'));
  }

  private async whenStarted(fn: () => Promise<void>): Promise<void> {
    if (this.started) await fn();
    else this.pending.push(fn);
  }

  /** The policy a queue must have: `standard` for cron queues, `stately` for everything else. */
  policyOf(name: string): QueuePolicy {
    return this.cronQueues.has(name) ? CRON_QUEUE_POLICY : KEYED_QUEUE_POLICY;
  }

  /**
   * Creates the queue with its policy (once per instance), recreating one an older release made with another.
   * Also re-checks when the wanted policy changed since: register() after start() creates the queue right away,
   * before a following schedule() marks it as a cron queue.
   */
  private ensureQueue(name: string): Promise<void> {
    const policy = this.policyOf(name);
    const known = this.ready.get(name);
    if (known?.policy === policy) return known.done;
    const previous = known ? known.done.catch(() => undefined) : Promise.resolve();
    const entry = { policy, done: previous.then(() => this.createOrMigrate(name, policy)) };
    entry.done.catch(() => {
      if (this.ready.get(name) === entry) this.ready.delete(name);
    });
    this.ready.set(name, entry);
    return entry.done;
  }

  private async createOrMigrate(name: string, policy: QueuePolicy): Promise<void> {
    await this.boss.createQueue(name, { policy });
    const existing = await this.boss.getQueue(name);
    if (!existing || existing.policy === policy) return;

    // pg-boss cannot change a queue's policy: recreate it and re-send what was still waiting.
    const waiting = await this.boss.findJobs<object>(name, { queued: true, limit: MIGRATE_MAX_JOBS });
    await this.boss.deleteQueue(name);
    await this.boss.createQueue(name, { policy });
    let requeued = 0;
    for (const job of waiting) {
      const id = await this.boss.send(name, job.data, {
        singletonKey: job.singletonKey ?? (policy === CRON_QUEUE_POLICY ? undefined : uniqueJobKey()),
        retryLimit: job.retryLimit,
        startAfter: job.startAfter,
      });
      if (id) requeued++;
    }
    this.log.warn({ queue: name, from: existing.policy, to: policy, waiting: waiting.length, requeued }, 'recreated job queue with a new policy');
  }

  async register<T>(name: string, handler: JobHandler<T>, opts: { concurrency?: number } = {}): Promise<void> {
    await this.whenStarted(async () => {
      await this.ensureQueue(name);
      const polling = this.opts.pollingIntervalSeconds ? { pollingIntervalSeconds: this.opts.pollingIntervalSeconds } : {};
      await this.boss.work<T>(name, { batchSize: 1, localConcurrency: opts.concurrency ?? 1, ...polling }, async (jobs) => {
        for (const job of jobs) {
          try {
            await handler(job.data);
          } catch (err) {
            this.log.error({ err, queue: name, jobId: job.id }, 'job failed');
            throw err;
          }
        }
      });
    });
  }

  async enqueue<T>(name: string, data: T, opts: JobOptions = {}): Promise<string | null> {
    if (!this.started) throw new Error('Job queue not started');
    await this.ensureQueue(name);
    const keyed = this.policyOf(name) !== CRON_QUEUE_POLICY;
    return this.boss.send(name, data as object, {
      // A keyless job on a keyed-policy queue gets a key of its own, so it is never deduplicated.
      singletonKey: opts.singletonKey ?? (keyed ? uniqueJobKey() : undefined),
      retryLimit: opts.retryLimit ?? 2,
      startAfter: opts.startAfterSeconds,
    });
  }

  async schedule<T>(name: string, cron: string, data?: T): Promise<void> {
    this.cronQueues.add(name);
    await this.whenStarted(async () => {
      await this.ensureQueue(name);
      // Cron times follow the server's time zone (`TZ` in .env), so a nightly job runs at night where the NAS is.
      await this.boss.schedule(name, cron, (data ?? {}) as object, { tz: serverTimeZone() });
    });
  }

  async start(): Promise<void> {
    await this.boss.start();
    this.started = true;
    for (const fn of this.pending.splice(0)) await fn();
  }

  async stop(): Promise<void> {
    if (this.started) await this.boss.stop({ graceful: true, timeout: 10_000 });
    this.started = false;
  }
}

/** In-process queue for tests and for `JOBS_ENABLED=false` (jobs then run inline, best effort). */
export class InlineJobQueue implements JobQueue {
  private handlers = new Map<string, JobHandler<unknown>>();
  private running = new Set<Promise<void>>();
  readonly scheduled: Array<{ name: string; cron: string; data: unknown }> = [];
  readonly enqueued: Array<{ name: string; data: unknown }> = [];
  /** When false, enqueue() only records jobs (tests can inspect `enqueued` and call `runAll`). */
  autoRun = true;

  constructor(private readonly log?: FastifyBaseLogger) {}

  async register<T>(name: string, handler: JobHandler<T>): Promise<void> {
    this.handlers.set(name, handler as JobHandler<unknown>);
  }

  async enqueue<T>(name: string, data: T): Promise<string | null> {
    this.enqueued.push({ name, data });
    if (!this.autoRun) return null;
    const handler = this.handlers.get(name);
    if (!handler) return null;
    const p = handler(data)
      .catch((err) => this.log?.error({ err, queue: name }, 'inline job failed'))
      .finally(() => this.running.delete(p));
    this.running.add(p);
    return null;
  }

  async schedule<T>(name: string, cron: string, data?: T): Promise<void> {
    this.scheduled.push({ name, cron, data });
  }

  /** Run a registered handler directly and await it (tests). */
  async run<T>(name: string, data: T): Promise<void> {
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`No handler registered for ${name}`);
    await handler(data);
  }

  /** Await every job started so far (including jobs enqueued by those jobs). */
  async drain(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running]);
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {
    await this.drain();
  }
}
