import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ErrorCodes, StreamTokenQuery } from '@viaucloudy/contracts';
import { AppError, errors } from '../../lib/errors';
import { mimeForContainer, sendFileWithRanges } from './file-stream';
import { codecsAttribute, masterPlaylist, mediaPlaylist } from './hls';
import { variantName, type PlaybackModuleService } from './service';
import type { SubtitleConverter } from './subtitles';

const SessionParams = z.object({ sessionId: z.string().uuid() });
const VariantParams = SessionParams.extend({ variant: z.string().regex(/^v\d{1,6}$/) });
/** `<n>.ts` (MPEG-TS), `<n>.m4s` (fMP4) or the fMP4 init segment `init.mp4`. */
const SegmentParams = VariantParams.extend({ segment: z.string().regex(/^(\d{1,6}\.(ts|m4s)|init\.mp4)$/) });
const SubtitleParams = SessionParams.extend({ file: z.string().regex(/^[A-Za-z0-9-]{1,64}\.vtt$/) });

const HLS_MIME = 'application/vnd.apple.mpegurl';

/**
 * Media URLs (docs/API.md → playback): authorised by the `?token=` stream token instead of a bearer header,
 * because native players / <video> cannot always add headers. Tokens are bound to one playback session.
 */
const streamRoutes: FastifyPluginAsyncZod<{ service: PlaybackModuleService; subtitles: SubtitleConverter }> = async (
  app,
  { service, subtitles },
) => {
  // Token-authorised, cookie-less → any origin may load them (Cast receivers, TV web apps, hls.js).
  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('access-control-allow-origin')) {
      reply.header('access-control-allow-origin', '*');
      reply.header('access-control-expose-headers', 'content-length, content-range, accept-ranges');
    }
    return payload;
  });

  const tokenQuery = (token: string) => `?token=${encodeURIComponent(token)}`;

  app.get(
    '/stream/:sessionId/master.m3u8',
    { schema: { params: SessionParams, querystring: StreamTokenQuery } },
    async (request, reply) => {
      const s = await service.authorizeStream(request.params.sessionId, request.query.token);
      if (s.session.method === 'direct_play') throw errors.notFound('HLS stream');
      const d = s.decision;
      const body = masterPlaylist({
        variantUri: `${variantName(d.generation)}/index.m3u8${tokenQuery(request.query.token)}`,
        bandwidthBps: d.bandwidthBps,
        width: d.video.width,
        height: d.video.height,
        frameRate: d.video.frameRate,
        codecs: codecsAttribute(d.video, d.audio),
      });
      return reply.header('cache-control', 'no-cache').type(HLS_MIME).send(body);
    },
  );

  app.get(
    '/stream/:sessionId/:variant/index.m3u8',
    { schema: { params: VariantParams, querystring: StreamTokenQuery } },
    async (request, reply) => {
      const s = await service.authorizeStream(request.params.sessionId, request.query.token);
      const plan = await service.streamPlan(s);
      if (request.params.variant !== plan.variant) throw errors.notFound('Variant');
      const body = mediaPlaylist({ segments: plan.segments, query: tokenQuery(request.query.token), segmentFormat: plan.segmentFormat });
      return reply.header('cache-control', 'no-cache').type(HLS_MIME).send(body);
    },
  );

  // GET + explicit HEAD: Fastify's automatic HEAD route would drain the whole file stream to discard it.
  app.route({
    method: ['GET', 'HEAD'],
    url: '/stream/:sessionId/:variant/:segment',
    schema: { params: SegmentParams, querystring: StreamTokenQuery },
    handler: async (request, reply) => {
      const s = await service.authorizeStream(request.params.sessionId, request.query.token);
      const plan = await service.streamPlan(s);
      if (request.params.variant !== plan.variant) throw errors.notFound('Variant');
      const name = request.params.segment;
      const fmp4 = plan.segmentFormat === 'fmp4';
      // Only the segment type the playlist lists exists.
      if (name === 'init.mp4' ? !fmp4 : name.endsWith('.m4s') !== fmp4) throw errors.notFound('Segment');
      const file =
        name === 'init.mp4' ? await service.manager.getInitSegment(plan) : await service.manager.getSegment(plan, Number.parseInt(name, 10));
      const st = await stat(file).catch(() => null);
      // Pruned in the meantime (the player seeked far away, or a replaced encoder's copy was cleaned up):
      // players retry a 503, and the retry produces the segment again.
      if (!st) throw new AppError(503, ErrorCodes.segmentNotReady, 'The segment is not ready yet, retry shortly');
      reply
        .header('content-length', String(st.size))
        .header('cache-control', 'private, max-age=3600')
        .type(fmp4 ? 'video/mp4' : 'video/mp2t');
      if (request.method === 'HEAD') return reply.send();
      return reply.send(createReadStream(file));
    },
  });

  app.route({
    method: ['GET', 'HEAD'],
    url: '/stream/:sessionId/file',
    schema: { params: SessionParams, querystring: StreamTokenQuery },
    handler: async (request, reply) => {
      const s = await service.authorizeStream(request.params.sessionId, request.query.token);
      // Only direct-play sessions may fetch the original (plan quality caps apply to HLS sessions).
      if (s.session.method !== 'direct_play') throw errors.notFound('File stream');
      return sendFileWithRanges(request, reply, s.media.path, mimeForContainer(s.decision.sourceContainer));
    },
  });

  app.get(
    '/stream/:sessionId/subtitles/:file',
    { schema: { params: SubtitleParams, querystring: StreamTokenQuery } },
    async (request, reply) => {
      const s = await service.authorizeStream(request.params.sessionId, request.query.token);
      const trackId = request.params.file.replace(/\.vtt$/, '');
      const track = await service.subtitleTrack(s, trackId);
      const file = await subtitles.getVttPath(
        track.kind === 'embedded'
          ? { kind: 'embedded', mediaFileId: s.media.id, mediaPath: s.media.path, mediaMtimeMs: s.media.mtimeMs, streamIndex: track.stream!.index }
          : { kind: 'external', mediaFileId: s.media.id, id: track.id, path: track.external!.path, format: track.external!.format },
      );
      const st = await stat(file);
      reply.header('content-length', String(st.size)).header('cache-control', 'private, max-age=3600').type('text/vtt; charset=utf-8');
      return reply.send(createReadStream(file));
    },
  );
};

export default streamRoutes;
