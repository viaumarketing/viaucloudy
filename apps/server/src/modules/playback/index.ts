import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { KeyframeIndexer } from './keyframes';
import playbackRoutes from './routes';
import { PlaybackModuleService } from './service';
import streamRoutes from './stream-routes';
import { SubtitleConverter } from './subtitles';
import { TranscodeManager } from './transcoder';

export const PLAYBACK_JOBS = {
  /** Every minute: end sessions whose heartbeat timed out and kill their transcoders. */
  reap: 'playback.reap',
} as const;

/**
 * `playback` module — playback decisions (direct play / direct stream / transcode), HLS transcoding with
 * on-demand segments and seek restarts, direct file streaming with Range, WebVTT subtitles, heartbeats &
 * resume points, watch history, stream-slot enforcement. Assigns `app.services.playback`.
 *
 * Disk layout under TRANSCODE_DIR: `<sessionId>/<variant>/j<n>/*.ts` (per session, removed when it ends and on
 * startup), `subs/<mediaFileId>/*.vtt` and `keyframes/<mediaFileId>.json` (persistent caches).
 */
const playbackModule: FastifyPluginAsyncZod = async (app) => {
  const log = app.log.child({ module: 'playback' });
  const { transcodeDir, ffmpegPath, ffprobePath, vaapiDevice } = app.config;
  const manager = new TranscodeManager({ transcodeDir, ffmpegPath, vaapiDevice, log });
  const keyframes = new KeyframeIndexer({ ffprobePath, cacheDir: path.join(transcodeDir, 'keyframes'), log });
  const subtitles = new SubtitleConverter({ ffmpegPath, cacheDir: path.join(transcodeDir, 'subs') });
  const service = new PlaybackModuleService({
    db: app.db,
    config: app.config,
    settings: app.services.settings,
    tokens: app.services.tokens,
    entitlements: app.services.entitlements,
    log,
    manager,
    keyframes,
    apiPrefix: app.prefix,
  });
  app.services.playback = service;

  await app.services.jobs.register(PLAYBACK_JOBS.reap, async () => {
    const ended = await service.reap();
    if (ended) log.info({ ended }, 'ended timed-out playback sessions');
  });
  await app.services.jobs.schedule(PLAYBACK_JOBS.reap, '* * * * *');

  app.addHook('onReady', async () => {
    try {
      await mkdir(transcodeDir, { recursive: true });
      const removed = await manager.cleanupLeftovers();
      if (removed) log.info({ removed }, 'removed leftover transcode folders');
    } catch (err) {
      log.warn({ err, transcodeDir }, 'could not prepare the transcode directory');
    }
  });
  app.addHook('onClose', async () => {
    await manager.stopAll();
  });

  await app.register(playbackRoutes, { service });
  // Media URLs carry the stream token in the query string and are requested every few seconds per viewer:
  // keep them out of the per-request info logs (no tokens in log files, no segment spam). Errors still log.
  await app.register(streamRoutes, { service, subtitles, logLevel: 'warn' });
};

export default playbackModule;
export { PlaybackModuleService } from './service';
