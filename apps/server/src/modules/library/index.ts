import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { LibraryService } from '../../services/types';

/**
 * `library` module — library CRUD (admin), filesystem browser, scanner (filename parsing + ffprobe), watchers.
 * Must assign `app.services.library` during registration.
 * TODO: implemented by the library module owner.
 */
const libraryModule: FastifyPluginAsyncZod = async (app) => {
  const stub: LibraryService = {
    requestScan: async () => {
      throw new Error('library service not implemented');
    },
    scanLibrary: async () => {
      throw new Error('library service not implemented');
    },
    status: () => [],
  };
  app.services.library = stub;
};

export default libraryModule;
