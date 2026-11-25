import { PgBoss } from 'pg-boss';
import type { FastifyBaseLogger } from 'fastify';

export type JobHandler<T = unknown> = (data: T) => Promise<void>;

export interface JobOptions {
  /** Deduplicate: only one queued/active job with this key at a time. */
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

export class PgBossJobQueue implements JobQueue {
  private boss: PgBoss;
  private started = false;
  private pending: Array<() => Promise<void>> = [];

  constructor(
    databaseUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {
    this.boss = new PgBoss({ connectionString: databaseUrl, schema: 'pgboss' });
    this.boss.on('error', (err: unknown) => this.log.error({ err }, 'pg-boss error'));
  }

  private async whenStarted(fn: () => Promise<void>): Promise<void> {
    if (this.started) await fn();
    else this.pending.push(fn);
  }

  async register<T>(name: string, handler: JobHandler<T>, opts: { concurrency?: number } = {}): Promise<void> {
    await this.whenStarted(async () => {
      await this.boss.createQueue(name);
      await this.boss.work<T>(name, { batchSize: 1, localConcurrency: opts.concurrency ?? 1 }, async (jobs) => {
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
    await this.boss.createQueue(name);
    return this.boss.send(name, data as object, {
      singletonKey: opts.singletonKey,
      retryLimit: opts.retryLimit ?? 2,
      startAfter: opts.startAfterSeconds,
    });
  }

  async schedule<T>(name: string, cron: string, data?: T): Promise<void> {
    await this.whenStarted(async () => {
      await this.boss.createQueue(name);
      await this.boss.schedule(name, cron, (data ?? {}) as object, { tz: 'UTC' });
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
