import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { accessRoutes } from './routes';
import { accessAdminRoutes } from './routes-admin';
import { ACCESS_JOBS, AccessModuleService } from './service';

/**
 * `access` module — who may watch: access levels, the access of each account (given by an admin, an invite link
 * or the default level), invite links and the hourly expiry job. Routes are mounted under /api/v1 (see
 * docs/API.md). Exposes `app.services.access` (AccessService) for other modules.
 */
const accessModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'access' });
  const service = new AccessModuleService(app.services, log);
  app.services.access = service;

  // First start: a couple of levels to invite people to. Never fatal (e.g. a replica racing on the insert).
  try {
    const created = await service.levels.ensureDefaults();
    if (created) log.info({ created }, 'created the default access levels');
  } catch (err) {
    log.error({ err }, 'could not create the default access levels');
  }

  await app.services.jobs.register(ACCESS_JOBS.expire, async () => {
    await service.expireAccess();
  });
  await app.services.jobs.schedule(ACCESS_JOBS.expire, '7 * * * *');

  await app.register(accessRoutes, { service });
  await app.register(accessAdminRoutes, { service });
};

export default accessModule;
export { AccessModuleService } from './service';
