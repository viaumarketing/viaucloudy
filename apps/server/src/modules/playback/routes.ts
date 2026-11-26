import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  NextEpisodeParams,
  NextEpisodeQuery,
  NextEpisodeResponse,
  OfflineProgressRequest,
  OkResponse,
  PlaybackInfo,
  PlaybackProgressRequest,
  PlaybackProgressResponse,
  PlaybackSessionParams,
  StartPlaybackRequest,
  StopPlaybackRequest,
  StopPlaybackResponse,
  SwitchPlaybackRequest,
} from '@viaucloudy/contracts';
import type { PlaybackContext, PlaybackModuleService } from './service';

/**
 * Playback API (docs/API.md → playback).
 *  - start / next / offline sync / switch: entitled (switch: visibility uses the session's own profile).
 *  - heartbeat / stop: account + session ownership only, so a lapsed subscription or a killed stream still gets
 *    a graceful `stop` instruction and the final resume point is saved.
 */
const playbackRoutes: FastifyPluginAsyncZod<{ service: PlaybackModuleService }> = async (app, { service }) => {
  const entitled = [app.authenticate, app.requireProfile, app.requireEntitlement];

  const context = (request: FastifyRequest): PlaybackContext => ({
    userId: request.auth!.userId,
    deviceId: request.auth!.deviceId,
    ip: request.ip ?? null,
    profile: request.profile!,
    entitlements: request.entitlements!,
  });

  app.post(
    '/playback/start',
    { schema: { body: StartPlaybackRequest, response: { 200: PlaybackInfo } }, onRequest: entitled },
    async (request) => service.start(context(request), request.body),
  );

  app.post(
    '/playback/:sessionId/progress',
    {
      schema: { params: PlaybackSessionParams, body: PlaybackProgressRequest, response: { 200: PlaybackProgressResponse } },
      onRequest: [app.authenticate],
    },
    async (request) => service.progress(request.auth!.userId, request.params.sessionId, request.body),
  );

  app.post(
    '/playback/:sessionId/stop',
    {
      schema: { params: PlaybackSessionParams, body: StopPlaybackRequest, response: { 200: StopPlaybackResponse } },
      onRequest: [app.authenticate],
    },
    async (request) => service.stop(request.auth!.userId, request.params.sessionId, request.body.positionMs),
  );

  app.post(
    '/playback/:sessionId/switch',
    {
      schema: { params: PlaybackSessionParams, body: SwitchPlaybackRequest, response: { 200: PlaybackInfo } },
      // Entitled like start; visibility is still judged by the session's own profile (see switchStream).
      onRequest: entitled,
    },
    async (request) =>
      service.switchStream({ userId: request.auth!.userId, entitlements: request.entitlements! }, request.params.sessionId, request.body),
  );

  app.get(
    '/playback/next/:titleId',
    {
      schema: { params: NextEpisodeParams, querystring: NextEpisodeQuery, response: { 200: NextEpisodeResponse } },
      onRequest: entitled,
    },
    async (request) => service.next(request.profile!, request.entitlements!, request.params.titleId, request.query.episodeId),
  );

  app.put(
    '/playback/progress',
    { schema: { body: OfflineProgressRequest, response: { 200: OkResponse } }, onRequest: entitled },
    async (request) => {
      await service.syncOffline(request.profile!, request.entitlements!, request.body.items);
      return { ok: true as const };
    },
  );
};

export default playbackRoutes;
