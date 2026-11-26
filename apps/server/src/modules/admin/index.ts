import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { collectionRoutes } from './collections';
import { operationsRoutes } from './operations';
import { settingsRoutes } from './settings';
import { statsRoutes } from './stats';
import { titleRoutes } from './titles';
import { userRoutes } from './users';

/**
 * `admin` module — the dashboard API (role admin/owner, every route runs `authenticate` + `requireAdmin`):
 * stats, accounts, title/episode editing, curated collections, runtime settings, live streams, audit log and
 * job queues. Routes are mounted under /api/v1 (see docs/API.md, section "admin"). Plans and subscription
 * grants (billing), libraries/media files (library) and metadata matching (metadata) live in their modules.
 */
const adminModule: FastifyPluginAsyncZod = async (app) => {
  await app.register(statsRoutes);
  await app.register(userRoutes);
  await app.register(titleRoutes);
  await app.register(collectionRoutes);
  await app.register(settingsRoutes);
  await app.register(operationsRoutes);
};

export default adminModule;
