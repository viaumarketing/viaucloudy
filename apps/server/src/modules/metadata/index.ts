import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { Id } from '@viaucloudy/contracts';
import { Semaphore } from './http';
import { imageRoutes, metadataAdminRoutes } from './routes';
import { METADATA_JOBS, MetadataModuleService, type RefreshTitleJob } from './service';

/** Payload of metadata.refresh-title (enqueued by this module and by the library scanner). */
const RefreshTitlePayload = z.object({ titleId: Id, force: z.boolean().optional() });
/** pg-boss honours `concurrency` per worker; the in-process queue (tests, JOBS_ENABLED=false) does not. */
const REFRESH_CONCURRENCY = 2;

/**
 * `metadata` module — TMDB / TVDB providers, matching, artwork cache, GET /images/:key and the admin metadata
 * endpoints (see docs/API.md). Assigns `app.services.metadata` (the library scanner depends on it).
 *
 * Jobs:
 *  - metadata.refresh-title       { titleId, force? } → refreshTitle (concurrency 2)
 *  - metadata.refresh-continuing  daily: still-airing shows (new episodes) + titles whose last refresh failed
 */
const metadataModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'metadata' });
  const service = new MetadataModuleService({
    db: app.db,
    settings: app.services.settings,
    jobs: app.services.jobs,
    configDir: app.config.configDir,
    serverSecret: app.config.jwtSecret,
    log,
  });
  app.services.metadata = service;

  const refreshSlots = new Semaphore(REFRESH_CONCURRENCY);
  await app.services.jobs.register<RefreshTitleJob>(
    METADATA_JOBS.refreshTitle,
    async (data) => {
      const parsed = RefreshTitlePayload.safeParse(data);
      if (!parsed.success) {
        // Retrying cannot fix a malformed payload: drop it instead of failing (and retrying) the job.
        log.warn({ data }, 'ignoring metadata.refresh-title job with an invalid payload');
        return;
      }
      const { titleId, force } = parsed.data;
      const outcome = await refreshSlots.run(() => service.refreshTitleWithOutcome(titleId, { force }));
      log.debug({ titleId, outcome }, 'metadata refresh job done');
    },
    { concurrency: REFRESH_CONCURRENCY },
  );
  await app.services.jobs.register(METADATA_JOBS.refreshContinuing, async () => {
    const queued = await service.refreshContinuing();
    log.info({ queued }, 'queued refresh of airing shows');
  });
  await app.services.jobs.schedule(METADATA_JOBS.refreshContinuing, '41 3 * * *');

  await app.register(imageRoutes, { service });
  await app.register(metadataAdminRoutes, { service });
};

export default metadataModule;
export { MetadataModuleService, METADATA_JOBS, refreshJobKey } from './service';
