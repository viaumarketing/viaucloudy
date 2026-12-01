import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { MARKERS_JOBS, MarkersService } from './service';

/**
 * `markers` module — finds skip-intro / skip-credits markers for episodes (named chapters, else audio shared with
 * neighbouring episodes). Assigns `app.services.markers`.
 *
 * Jobs:
 *  - markers.detect     a batch of pending seasons (after library scans, from the admin; re-queues itself)
 *  - markers.scheduled  every 15 minutes: queues markers.detect
 */
const markersModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'markers' });
  const service = new MarkersService({
    db: app.db,
    settings: app.services.settings,
    jobs: app.services.jobs,
    log,
    ffmpegPath: app.config.ffmpegPath,
    ffprobePath: app.config.ffprobePath,
  });
  app.services.markers = service;

  await app.services.jobs.register(MARKERS_JOBS.detect, async () => {
    await service.runPending();
  });
  await app.services.jobs.register(MARKERS_JOBS.scheduled, async () => {
    await service.queue();
  });
  await app.services.jobs.schedule(MARKERS_JOBS.scheduled, '*/15 * * * *');
};

export default markersModule;
export { MARKERS_JOBS, MarkersService } from './service';
