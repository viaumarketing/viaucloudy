import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { libraries } from '../../db/schema';
import { FfprobeProber } from './probe';
import libraryRoutes from './routes';
import { LibraryServiceImpl, SCAN_JOB, SCHEDULED_SCANS_CRON, SCHEDULED_SCANS_JOB, type ScanJobData } from './service';
import { LibraryWatchers } from './watchers';

/**
 * `library` module — library CRUD (admin), MEDIA_ROOTS-confined folder browser, scanner (filename parsing,
 * ffprobe, grouping into titles/seasons/episodes, sidecar subtitles), filesystem watchers and scheduled scans.
 * Assigns `app.services.library`. Naming conventions: docs/MEDIA_NAMING.md.
 */
const libraryModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'library' });
  const service = new LibraryServiceImpl({
    db: app.db,
    config: app.config,
    jobs: app.services.jobs,
    log,
    prober: new FfprobeProber(app.config.ffprobePath),
  });
  app.services.library = service;

  // Watchers are pointless in tests and in API-only replicas (JOBS_ENABLED=false).
  const watchers =
    app.config.env !== 'test' && app.config.jobsEnabled
      ? new LibraryWatchers({
          log,
          onChange: (libraryId) => {
            service.requestScan(libraryId).catch((err) => log.warn({ err, libraryId }, 'watcher-triggered scan failed'));
          },
        })
      : null;

  // Serialized: concurrent admin edits must not apply an older snapshot of the libraries after a newer one.
  let syncChain: Promise<void> = Promise.resolve();
  const syncWatchers = (): Promise<void> => {
    if (!watchers) return Promise.resolve();
    const run = async () => {
      const rows = await app.db
        .select({ id: libraries.id, paths: libraries.paths })
        .from(libraries)
        .where(and(eq(libraries.isEnabled, true), eq(libraries.watchForChanges, true)));
      await watchers.sync(rows);
    };
    const next = syncChain.then(run, run);
    syncChain = next.catch(() => undefined);
    return next;
  };

  await app.services.jobs.register<ScanJobData>(SCAN_JOB, (data) => service.handleScanJob(data), { concurrency: 2 });
  await app.services.jobs.register(SCHEDULED_SCANS_JOB, async () => {
    await service.runScheduledScans();
  });
  await app.services.jobs.schedule(SCHEDULED_SCANS_JOB, SCHEDULED_SCANS_CRON);

  app.addHook('onReady', async () => {
    try {
      await syncWatchers();
    } catch (err) {
      log.warn({ err }, 'could not start library watchers');
    }
  });
  // preClose, not onClose: the root onClose hook (src/app.ts) stops the job queue and may close the DB pool, and
  // it runs *before* child-plugin onClose hooks. Watchers must stop first (a debounced change would otherwise
  // try to enqueue on a stopped queue) and running scans must abort while the database is still reachable —
  // pg-boss' graceful stop would otherwise wait for a scan that does not know it should stop.
  const shutdown = async () => {
    await watchers?.close();
    await service.close();
  };
  app.addHook('preClose', shutdown);
  app.addHook('onClose', shutdown); // idempotent fallback (both close() calls are no-ops the second time)

  await app.register(libraryRoutes, { service, syncWatchers });
};

export default libraryModule;
