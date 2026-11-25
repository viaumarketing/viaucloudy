import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { MetadataService } from '../../services/types';

/**
 * `metadata` module — TMDB / TVDB providers, matching, image cache and GET /images/:key.
 * Must assign `app.services.metadata` during registration (library depends on it).
 * TODO: implemented by the metadata module owner.
 */
const notImplemented = async (): Promise<never> => {
  throw new Error('metadata service not implemented');
};

const metadataModule: FastifyPluginAsyncZod = async (app) => {
  const stub: MetadataService = {
    status: async () => ({ tmdb: false, tvdb: false }),
    refreshTitle: notImplemented,
    searchCandidates: notImplemented,
    applyMatch: notImplemented,
    refreshShowEpisodes: notImplemented,
  };
  app.services.metadata = stub;
};

export default metadataModule;
