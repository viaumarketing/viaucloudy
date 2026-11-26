import { createReadStream } from 'node:fs';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ApplyMatchRequest,
  ImageParams,
  ImageQuery,
  MatchCandidateList,
  MatchCandidatesQuery,
  MetadataStatusResponse,
  MetadataTitleParams,
  OkResponse,
  RefreshAllMetadataRequest,
  RefreshAllMetadataResponse,
  RefreshTitleRequest,
} from '@viaucloudy/contracts';
import { eq } from 'drizzle-orm';
import { libraries, titles } from '../../db/schema';
import { errors } from '../../lib/errors';
import type { MetadataModuleService } from './service';

export interface MetadataRouteOptions {
  service: MetadataModuleService;
}

const IMMUTABLE = 'public, max-age=31536000, immutable';
const secured = [{ bearerAuth: [] }];

/** GET /images/:key — public artwork (resized + disk-cached). */
export const imageRoutes: FastifyPluginAsyncZod<MetadataRouteOptions> = async (app, { service }) => {
  app.get(
    '/images/:key',
    {
      schema: {
        tags: ['metadata'],
        summary: 'Artwork by key (resized with ?w=, re-encoded with ?format=webp|jpeg); original when w/format are omitted',
        params: ImageParams,
        querystring: ImageQuery,
      },
    },
    async (request, reply) => {
      const { key } = request.params;
      const image = await service.images.serve(key, {
        width: request.query.w,
        format: request.query.format,
        // Keys (and therefore renditions) are immutable: a matching ETag is always still valid → 304 without rendering.
        ifNoneMatch: request.headers['if-none-match'],
      });
      if (!image) throw errors.notFound('Image');
      reply
        .header('cache-control', IMMUTABLE)
        .header('etag', image.etag)
        .header('x-content-type-options', 'nosniff')
        .header('vary', 'accept-encoding');
      if (image.notModified) return reply.code(304).send();
      return reply.type(image.contentType).header('content-length', image.size).send(createReadStream(image.file));
    },
  );
};

/** Admin metadata endpoints (role admin/owner). */
export const metadataAdminRoutes: FastifyPluginAsyncZod<MetadataRouteOptions> = async (app, { service }) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  const loadTitle = async (id: string) => {
    const [row] = await app.db
      .select({ id: titles.id, type: titles.type, title: titles.title, year: titles.year, provider: libraries.metadataProvider, language: libraries.language })
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(eq(titles.id, id))
      .limit(1);
    if (!row) throw errors.notFound('Title');
    return row;
  };

  app.get(
    '/admin/metadata/status',
    {
      onRequest,
      schema: {
        tags: ['admin', 'metadata'],
        summary: 'Test TMDB / TVDB credentials',
        security: secured,
        response: { 200: MetadataStatusResponse },
      },
    },
    async () => service.testProviders(),
  );

  app.get(
    '/admin/titles/:id/match-candidates',
    {
      onRequest,
      schema: {
        tags: ['admin', 'metadata'],
        summary: 'Search providers for the "Fix match" dialog (defaults to the title name/year and library provider)',
        security: secured,
        params: MetadataTitleParams,
        querystring: MatchCandidatesQuery,
        response: { 200: MatchCandidateList },
      },
    },
    async (request) => {
      const title = await loadTitle(request.params.id);
      const { q, year, provider } = request.query;
      return service.searchCandidates({
        type: title.type,
        query: q ?? title.title,
        // The stored year only makes sense for the stored name.
        year: year ?? (q ? undefined : (title.year ?? undefined)),
        // Omitted → the library's provider strategy (TVDB only when preferred *and* configured).
        provider,
        preferredProvider: title.provider,
        language: title.language,
      });
    },
  );

  app.post(
    '/admin/titles/:id/match',
    {
      onRequest,
      schema: {
        tags: ['admin', 'metadata'],
        summary: 'Pin a title to a provider id (locks it) and refresh its metadata',
        security: secured,
        params: MetadataTitleParams,
        body: ApplyMatchRequest,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const { provider, providerId } = request.body;
      await service.applyMatch(request.params.id, provider, providerId);
      await app.services.audit.record({
        actorUserId: request.auth!.userId,
        action: 'metadata.match',
        targetType: 'title',
        targetId: request.params.id,
        ip: request.ip,
        meta: { provider, providerId },
      });
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/titles/:id/refresh',
    {
      onRequest,
      schema: {
        tags: ['admin', 'metadata'],
        summary: 'Refresh one title now (force overwrites locked fields)',
        security: secured,
        params: MetadataTitleParams,
        body: RefreshTitleRequest.nullish(),
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      await loadTitle(request.params.id);
      const force = request.body?.force ?? false;
      await service.refreshTitle(request.params.id, { force });
      await app.services.audit.record({
        actorUserId: request.auth!.userId,
        action: 'metadata.refresh',
        targetType: 'title',
        targetId: request.params.id,
        ip: request.ip,
        meta: { force },
      });
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/metadata/refresh-all',
    {
      onRequest,
      schema: {
        tags: ['admin', 'metadata'],
        summary: 'Queue a metadata refresh of every title (optionally one library)',
        security: secured,
        body: RefreshAllMetadataRequest.nullish(),
        response: { 200: RefreshAllMetadataResponse },
      },
    },
    async (request) => {
      const force = request.body?.force ?? false;
      const libraryId = request.body?.libraryId;
      if (libraryId) {
        const [lib] = await app.db.select({ id: libraries.id }).from(libraries).where(eq(libraries.id, libraryId)).limit(1);
        if (!lib) throw errors.notFound('Library');
      }
      const queued = await service.refreshAll({ force, libraryId });
      await app.services.audit.record({
        actorUserId: request.auth!.userId,
        action: 'metadata.refresh_all',
        targetType: libraryId ? 'library' : undefined,
        targetId: libraryId,
        ip: request.ip,
        meta: { queued, force },
      });
      return { ok: true as const, queued };
    },
  );
};
