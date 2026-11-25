import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { PlaybackService } from '../../services/types';

/**
 * `playback` module — playback decisions, direct play, HLS transcoding, subtitles, progress, stream limits.
 * Must assign `app.services.playback` during registration.
 * TODO: implemented by the playback module owner.
 */
const playbackModule: FastifyPluginAsyncZod = async (app) => {
  const stub: PlaybackService = {
    activeSessions: async () => [],
    stopSession: async () => {},
    stopUserSessions: async () => {},
  };
  app.services.playback = stub;
};

export default playbackModule;
