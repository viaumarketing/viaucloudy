import { and, asc, eq, getTableColumns, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import {
  AdminDetectMarkersResponse,
  AdminEpisode,
  AdminIdParams,
  AdminTitleDetail,
  AdminTitleListQuery,
  AdminTitlePage,
  AdminUpdateEpisodeRequest,
  AdminUpdateSeasonRequest,
  AdminUpdateTitleRequest,
  maturityFromRating,
  type AdminSeason,
  type AdminTitle,
  type AdminTitleSort,
} from '@viaucloudy/contracts';
import type { Db, DbOrTx } from '../../db/client';
import { collectionItems, collections, episodes, genres, libraries, mediaFiles, seasons, titleGenres, titles } from '../../db/schema';
import { sha256 } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { slugify, sortTitleOf } from '../metadata/model';
import { afterCursor, cursorOrderBy, cursorValues, decodeCursor, pageOf, type CursorOrder } from './cursor';
import { actorOf, ADMIN_TAGS, containsPattern, iso, nullableText, qualified, SECURED } from './shared';

type TitleRow = Omit<typeof titles.$inferSelect, 'searchVector'>;
type EpisodeRow = typeof episodes.$inferSelect;

/** Every `titles` column except the generated full-text vector. */
const { searchVector: _searchVector, ...titleColumns } = getTableColumns(titles);

const TITLE_ORDERS: Record<AdminTitleSort, CursorOrder> = {
  title: {
    scope: 'admin-titles:title',
    dir: 'asc',
    keys: [
      { expr: sql`lower(${titles.sortTitle})`, cast: 'text' },
      { expr: titles.id, cast: 'uuid' },
    ],
  },
  added: {
    scope: 'admin-titles:added',
    dir: 'desc',
    keys: [
      { expr: titles.addedAt, cast: 'timestamptz' },
      { expr: titles.id, cast: 'uuid' },
    ],
  },
  updated: {
    scope: 'admin-titles:updated',
    dir: 'desc',
    keys: [
      { expr: titles.updatedAt, cast: 'timestamptz' },
      { expr: titles.id, cast: 'uuid' },
    ],
  },
};

/**
 * Media files of the outer `titles` row: movie files (linked to the title directly) plus the files of the
 * show's episodes. Two index-backed subqueries instead of an OR so Postgres can use media_files indexes.
 */
const titleFileCount = (missing: boolean) =>
  sql<number>`(
    (select count(*) from ${mediaFiles} mf
      where mf.title_id = ${qualified(titles.id)} and mf.episode_id is null and mf.is_missing = ${missing})
    + (select count(*) from ${mediaFiles} mf inner join ${episodes} e on e.id = mf.episode_id
      where e.title_id = ${qualified(titles.id)} and mf.is_missing = ${missing})
  )`.mapWith(Number);

const listColumns = {
  t: titleColumns,
  libraryName: libraries.name,
  fileCount: titleFileCount(false),
  missingFileCount: titleFileCount(true),
  seasonCount: sql<number>`(select count(*) from ${seasons} s where s.title_id = ${qualified(titles.id)})`.mapWith(Number),
  episodeCount: sql<number>`(select count(*) from ${episodes} e where e.title_id = ${qualified(titles.id)})`.mapWith(Number),
};

interface TitleListRow {
  t: TitleRow;
  libraryName: string;
  fileCount: number;
  missingFileCount: number;
  seasonCount: number;
  episodeCount: number;
}

function toAdminTitle(r: TitleListRow): AdminTitle {
  const t = r.t;
  return {
    id: t.id,
    libraryId: t.libraryId,
    libraryName: r.libraryName,
    type: t.type,
    title: t.title,
    originalTitle: t.originalTitle,
    year: t.year,
    contentRating: t.contentRating,
    maturityLevel: t.maturityLevel,
    metadataStatus: t.metadataStatus,
    metadataProvider: t.metadataProvider,
    metadataUpdatedAt: iso(t.metadataUpdatedAt),
    tmdbId: t.tmdbId,
    tvdbId: t.tvdbId,
    imdbId: t.imdbId,
    isLocked: t.isLocked,
    isHidden: t.isHidden,
    availableFrom: iso(t.availableFrom),
    images: { poster: t.posterKey, backdrop: t.backdropKey, thumb: t.thumbKey, logo: t.logoKey },
    fileCount: r.fileCount,
    missingFileCount: r.missingFileCount,
    seasonCount: r.seasonCount,
    episodeCount: r.episodeCount,
    addedAt: t.addedAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

async function listTitles(db: Db, query: z.infer<typeof AdminTitleListQuery>): Promise<AdminTitlePage> {
  const order = TITLE_ORDERS[query.sort];
  const filters: SQL[] = [];
  if (query.q) {
    const pattern = containsPattern(query.q);
    const matches: SQL[] = [ilike(titles.title, pattern), ilike(titles.originalTitle, pattern)];
    // Admins often paste a provider id: "27205" (TMDB / TVDB) or "tt1375666" (IMDb).
    if (/^\d{1,9}$/.test(query.q)) matches.push(eq(titles.tmdbId, Number(query.q)), eq(titles.tvdbId, Number(query.q)));
    if (/^tt\d{5,10}$/i.test(query.q)) matches.push(eq(titles.imdbId, query.q.toLowerCase()));
    filters.push(or(...matches)!);
  }
  if (query.type) filters.push(eq(titles.type, query.type));
  if (query.libraryId) filters.push(eq(titles.libraryId, query.libraryId));
  if (query.status === 'locked') filters.push(or(eq(titles.isLocked, true), eq(titles.metadataStatus, 'locked'))!);
  else if (query.status) filters.push(eq(titles.metadataStatus, query.status));
  if (query.hidden) filters.push(eq(titles.isHidden, query.hidden === 'true'));

  const after = decodeCursor(order, query.cursor);
  const rows = await db
    .select({ ...listColumns, cursor: cursorValues(order) })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(...filters, ...(after ? [afterCursor(order, after)] : [])))
    .orderBy(...cursorOrderBy(order))
    .limit(query.limit + 1);
  const { rows: pageRows, nextCursor } = pageOf(order, rows, query.limit);
  return { items: pageRows.map(toAdminTitle), nextCursor };
}

/** Longest present file + present file count per episode (correlated on the outer `episodes` row). */
const episodeFileColumns = {
  fileCount: sql<number>`(select count(*) from ${mediaFiles} mf where mf.episode_id = ${qualified(episodes.id)} and not mf.is_missing)`.mapWith(
    Number,
  ),
  durationMs: sql<number | null>`(select max(mf.duration_ms) from ${mediaFiles} mf where mf.episode_id = ${qualified(episodes.id)} and not mf.is_missing)`.mapWith(
    (v: unknown) => (v === null ? null : Number(v)),
  ),
};

function toAdminEpisode(e: EpisodeRow, files: { fileCount: number; durationMs: number | null }): AdminEpisode {
  return {
    id: e.id,
    titleId: e.titleId,
    seasonId: e.seasonId,
    seasonNumber: e.seasonNumber,
    episodeNumber: e.episodeNumber,
    name: e.name,
    overview: e.overview,
    airDate: e.airDate,
    runtimeMinutes: e.runtimeMinutes,
    still: e.stillKey,
    introStartMs: e.introStartMs,
    introEndMs: e.introEndMs,
    creditsStartMs: e.creditsStartMs,
    markersSource: e.markersSource,
    durationMs: files.durationMs,
    fileCount: files.fileCount,
  };
}

async function loadEpisode(db: DbOrTx, episodeId: string): Promise<AdminEpisode | null> {
  const [row] = await db
    .select({ e: episodes, ...episodeFileColumns })
    .from(episodes)
    .where(eq(episodes.id, episodeId));
  return row ? toAdminEpisode(row.e, row) : null;
}

export async function loadTitleDetail(db: Db, titleId: string): Promise<AdminTitleDetail> {
  const [titleRows, genreRows, collectionRows, seasonRows, episodeRows, looseFiles, episodeFiles] = await Promise.all([
    db
      .select({ t: titleColumns, libraryName: libraries.name })
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(eq(titles.id, titleId)),
    db
      .select({ name: genres.name })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(eq(titleGenres.titleId, titleId))
      .orderBy(titleGenres.sortOrder, genres.name),
    db
      .select({ id: collections.id, name: collections.name })
      .from(collectionItems)
      .innerJoin(collections, eq(collections.id, collectionItems.collectionId))
      .where(eq(collectionItems.titleId, titleId))
      .orderBy(collections.sortOrder, collections.name),
    db.select().from(seasons).where(eq(seasons.titleId, titleId)).orderBy(asc(seasons.seasonNumber)),
    db
      .select({ e: episodes, ...episodeFileColumns })
      .from(episodes)
      .where(eq(episodes.titleId, titleId))
      .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber)),
    // Media files in two index-backed queries (an OR across the episodes join forces sequential scans of both
    // tables): files linked to the title itself (movies), then the files of its episodes in episode order.
    db
      .select({ f: mediaFiles })
      .from(mediaFiles)
      .where(and(eq(mediaFiles.titleId, titleId), isNull(mediaFiles.episodeId)))
      .orderBy(mediaFiles.path),
    db
      .select({ f: mediaFiles, seasonNumber: episodes.seasonNumber, episodeNumber: episodes.episodeNumber })
      .from(episodes)
      .innerJoin(mediaFiles, eq(mediaFiles.episodeId, episodes.id))
      .where(eq(episodes.titleId, titleId))
      .orderBy(asc(episodes.seasonNumber), asc(episodes.episodeNumber), mediaFiles.path),
  ]);
  const head = titleRows[0];
  if (!head) throw errors.notFound('Title');
  const t = head.t;
  const fileRows: Array<{ f: typeof mediaFiles.$inferSelect; seasonNumber: number | null; episodeNumber: number | null }> = [
    ...looseFiles.map(({ f }) => ({ f, seasonNumber: null, episodeNumber: null })),
    ...episodeFiles,
  ];

  const bySeason = new Map<string, AdminEpisode[]>();
  for (const row of episodeRows) {
    const list = bySeason.get(row.e.seasonId) ?? [];
    list.push(toAdminEpisode(row.e, row));
    bySeason.set(row.e.seasonId, list);
  }
  const seasonList: AdminSeason[] = seasonRows.map((s) => {
    const eps = bySeason.get(s.id) ?? [];
    return {
      id: s.id,
      seasonNumber: s.seasonNumber,
      name: s.name,
      overview: s.overview,
      airDate: s.airDate,
      poster: s.posterKey,
      availableFrom: iso(s.availableFrom),
      isHidden: s.isHidden,
      episodeCount: eps.length,
      availableEpisodeCount: eps.filter((e) => e.fileCount > 0).length,
      episodes: eps,
    };
  });

  const present = fileRows.filter((r) => !r.f.isMissing).length;
  return {
    ...toAdminTitle({
      t,
      libraryName: head.libraryName,
      fileCount: present,
      missingFileCount: fileRows.length - present,
      seasonCount: seasonRows.length,
      episodeCount: episodeRows.length,
    }),
    sortTitle: t.sortTitle,
    overview: t.overview,
    tagline: t.tagline,
    releaseDate: t.releaseDate,
    endDate: t.endDate,
    status: t.status,
    runtimeMinutes: t.runtimeMinutes,
    originalLanguage: t.originalLanguage,
    countries: t.countries,
    studios: t.studios,
    popularity: t.popularity,
    voteAverage: t.voteAverage,
    voteCount: t.voteCount,
    trailerYoutubeKey: t.trailerYoutubeKey,
    folderPath: t.folderPath,
    genres: genreRows.map((g) => g.name),
    collections: collectionRows,
    seasons: seasonList,
    mediaFiles: fileRows.map(({ f, seasonNumber, episodeNumber }) => ({
      id: f.id,
      path: f.path,
      episodeId: f.episodeId,
      seasonNumber,
      episodeNumber,
      sizeBytes: f.sizeBytes,
      durationMs: f.durationMs,
      container: f.container,
      videoCodec: f.videoCodec,
      width: f.width,
      height: f.height,
      hdr: f.hdr,
      edition: f.edition,
      matchStatus: f.matchStatus,
      isMissing: f.isMissing,
      addedAt: f.addedAt.toISOString(),
    })),
  };
}

/**
 * Genre slug as the metadata module derives it (so admin-entered "Sci-Fi & Fantasy" merges with the provider
 * genre of the same name). Names without any ASCII letter/digit get a stable hash slug.
 */
const genreSlug = (name: string): string => slugify(name) || `genre-${sha256(name.toLowerCase()).slice(0, 12)}`;

/** Replaces a title's genres with `names` (in order), creating unknown genres. */
async function replaceGenres(tx: DbOrTx, titleId: string, names: string[]): Promise<void> {
  const seen = new Set<string>();
  const list: Array<{ name: string; slug: string }> = [];
  for (const raw of names) {
    const name = raw.trim();
    const slug = genreSlug(name);
    if (!name || seen.has(slug)) continue;
    seen.add(slug);
    list.push({ name, slug });
  }
  await tx.delete(titleGenres).where(eq(titleGenres.titleId, titleId));
  if (list.length === 0) return;
  // No-op update so RETURNING yields existing genres too (their canonical name is kept).
  const rows = await tx
    .insert(genres)
    .values(list)
    .onConflictDoUpdate({ target: genres.slug, set: { name: sql`${genres.name}` } })
    .returning({ id: genres.id, slug: genres.slug });
  const ids = new Map(rows.map((r) => [r.slug, r.id]));
  await tx.insert(titleGenres).values(list.map((g, i) => ({ titleId, genreId: ids.get(g.slug)!, sortOrder: i })));
}

type MarkerSet = { introStartMs: number | null; introEndMs: number | null; creditsStartMs: number | null };

/** Skip-intro / credits markers must make sense on the timeline (and fit the file when its length is known). */
export function validateMarkers(m: MarkerSet, durationMs: number | null): void {
  const { introStartMs: start, introEndMs: end, creditsStartMs: credits } = m;
  if ((start === null) !== (end === null)) {
    throw errors.badRequest('introStartMs and introEndMs must be set (or cleared) together', { field: 'introEndMs' });
  }
  if (start !== null && end !== null && start >= end) {
    throw errors.badRequest('introStartMs must be before introEndMs', { field: 'introStartMs' });
  }
  if (end !== null && credits !== null && end > credits) {
    throw errors.badRequest('The intro must end before the credits start', { field: 'creditsStartMs' });
  }
  if (durationMs !== null && durationMs > 0) {
    if (end !== null && end > durationMs) {
      throw errors.badRequest(`introEndMs is past the end of the episode (${durationMs} ms)`, { field: 'introEndMs', durationMs });
    }
    if (credits !== null && credits > durationMs) {
      throw errors.badRequest(`creditsStartMs is past the end of the episode (${durationMs} ms)`, {
        field: 'creditsStartMs',
        durationMs,
      });
    }
  }
}

async function updateTitle(
  app: FastifyInstance,
  titleId: string,
  body: z.infer<typeof AdminUpdateTitleRequest>,
  actor: ReturnType<typeof actorOf>,
): Promise<AdminTitleDetail> {
  const current = await app.db.query.titles.findFirst({
    where: eq(titles.id, titleId),
    columns: { id: true, isLocked: true },
  });
  if (!current) throw errors.notFound('Title');

  const patch: Partial<typeof titles.$inferInsert> = {};
  let edited = false; // any metadata field (everything but isHidden / isLocked)
  if (body.title !== undefined) {
    patch.title = body.title;
    patch.sortTitle = sortTitleOf(body.title);
    edited = true;
  }
  if (body.originalTitle !== undefined) {
    patch.originalTitle = nullableText(body.originalTitle);
    edited = true;
  }
  if (body.overview !== undefined) {
    patch.overview = nullableText(body.overview);
    edited = true;
  }
  if (body.tagline !== undefined) {
    patch.tagline = nullableText(body.tagline);
    edited = true;
  }
  if (body.year !== undefined) {
    patch.year = body.year;
    edited = true;
  }
  if (body.contentRating !== undefined) {
    patch.contentRating = nullableText(body.contentRating);
    // The certification drives the maturity level unless the admin sets the level explicitly.
    if (body.maturityLevel === undefined) patch.maturityLevel = maturityFromRating(patch.contentRating);
    edited = true;
  }
  if (body.maturityLevel !== undefined) {
    patch.maturityLevel = body.maturityLevel;
    edited = true;
  }
  if (body.genres !== undefined) edited = true;
  if (body.isHidden !== undefined) patch.isHidden = body.isHidden;
  // Scheduling a release is not a metadata edit: it does not lock the title.
  if (body.availableFrom !== undefined) patch.availableFrom = body.availableFrom === null ? null : new Date(body.availableFrom);
  // Admin edits must survive automatic metadata refreshes: lock unless explicitly told not to.
  if (body.isLocked !== undefined) patch.isLocked = body.isLocked;
  else if (edited) patch.isLocked = true;

  if (Object.keys(patch).length > 0 || body.genres !== undefined) {
    await app.db.transaction(async (tx) => {
      if (Object.keys(patch).length > 0) await tx.update(titles).set(patch).where(eq(titles.id, titleId));
      if (body.genres !== undefined) await replaceGenres(tx, titleId, body.genres);
    });
    await app.services.audit.record({
      actorUserId: actor.userId,
      action: 'admin.title.update',
      targetType: 'title',
      targetId: titleId,
      ip: actor.ip,
      meta: { fields: Object.keys(body), isLocked: patch.isLocked ?? current.isLocked },
    });
  }
  return loadTitleDetail(app.db, titleId);
}

async function updateEpisode(
  app: FastifyInstance,
  episodeId: string,
  body: z.infer<typeof AdminUpdateEpisodeRequest>,
  actor: ReturnType<typeof actorOf>,
): Promise<AdminEpisode> {
  const [row] = await app.db
    .select({ e: episodes, ...episodeFileColumns })
    .from(episodes)
    .where(eq(episodes.id, episodeId));
  if (!row) throw errors.notFound('Episode');
  const ep = row.e;

  const markers: MarkerSet = {
    introStartMs: body.introStartMs !== undefined ? body.introStartMs : ep.introStartMs,
    introEndMs: body.introEndMs !== undefined ? body.introEndMs : ep.introEndMs,
    creditsStartMs: body.creditsStartMs !== undefined ? body.creditsStartMs : ep.creditsStartMs,
  };
  const markersChanged = body.introStartMs !== undefined || body.introEndMs !== undefined || body.creditsStartMs !== undefined;
  if (markersChanged) validateMarkers(markers, row.durationMs);

  const patch: Partial<typeof episodes.$inferInsert> = {};
  if (body.name !== undefined) patch.name = body.name;
  if (body.overview !== undefined) patch.overview = nullableText(body.overview);
  // Typed in by an admin: detection never overwrites them (also when they were cleared on purpose).
  if (markersChanged) Object.assign(patch, markers, { markersSource: 'manual' as const, markersCheckedAt: new Date() });
  const textEdited = body.name !== undefined || body.overview !== undefined;

  if (Object.keys(patch).length > 0) {
    await app.db.transaction(async (tx) => {
      await tx.update(episodes).set(patch).where(eq(episodes.id, episodeId));
      // Episode names/overviews come from the provider: lock the show so a refresh keeps the admin's text.
      if (textEdited) await tx.update(titles).set({ isLocked: true }).where(eq(titles.id, ep.titleId));
    });
    await app.services.audit.record({
      actorUserId: actor.userId,
      action: 'admin.episode.update',
      targetType: 'episode',
      targetId: episodeId,
      ip: actor.ip,
      meta: { titleId: ep.titleId, fields: Object.keys(body), ...(markersChanged ? { markers } : {}) },
    });
  }
  return (await loadEpisode(app.db, episodeId))!;
}

export const titleRoutes: FastifyPluginAsyncZod = async (app) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/titles',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Titles with metadata status and file counts',
        security: SECURED,
        querystring: AdminTitleListQuery,
        response: { 200: AdminTitlePage },
      },
    },
    async (request) => listTitles(app.db, request.query),
  );

  app.get(
    '/admin/titles/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Title with seasons, episodes (markers) and media files',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: AdminTitleDetail },
      },
    },
    async (request) => loadTitleDetail(app.db, request.params.id),
  );

  app.patch(
    '/admin/titles/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Edit title metadata (locks the title against automatic refreshes)',
        security: SECURED,
        params: AdminIdParams,
        body: AdminUpdateTitleRequest,
        response: { 200: AdminTitleDetail },
      },
    },
    async (request) => updateTitle(app, request.params.id, request.body, actorOf(request)),
  );

  app.patch(
    '/admin/episodes/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Edit an episode (name, overview, skip-intro / credits markers)',
        security: SECURED,
        params: AdminIdParams,
        body: AdminUpdateEpisodeRequest,
        response: { 200: AdminEpisode },
      },
    },
    async (request) => updateEpisode(app, request.params.id, request.body, actorOf(request)),
  );

  app.patch(
    '/admin/seasons/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Schedule a season ("coming soon" before `availableFrom`) and/or hide it from viewers (`isHidden`)',
        security: SECURED,
        params: AdminIdParams,
        body: AdminUpdateSeasonRequest,
        response: { 200: AdminTitleDetail },
      },
    },
    async (request) => {
      const patch: Partial<typeof seasons.$inferInsert> = {};
      if (request.body.availableFrom !== undefined) {
        patch.availableFrom = request.body.availableFrom === null ? null : new Date(request.body.availableFrom);
      }
      if (request.body.isHidden !== undefined) patch.isHidden = request.body.isHidden;
      const [season] = await app.db
        .update(seasons)
        .set(patch)
        .where(eq(seasons.id, request.params.id))
        .returning({ id: seasons.id, titleId: seasons.titleId, seasonNumber: seasons.seasonNumber });
      if (!season) throw errors.notFound('Season');
      const actor = actorOf(request);
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: request.body.isHidden !== undefined ? 'admin.season.visibility' : 'admin.season.schedule',
        targetType: 'season',
        targetId: season.id,
        ip: actor.ip,
        meta: { titleId: season.titleId, seasonNumber: season.seasonNumber, ...request.body },
      });
      return loadTitleDetail(app.db, season.titleId);
    },
  );

  app.post(
    '/admin/titles/:id/markers/detect',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Detect skip-intro / credits markers again for a show (markers typed in by an admin are kept)',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: AdminDetectMarkersResponse },
      },
    },
    async (request) => {
      const [title] = await app.db.select({ id: titles.id }).from(titles).where(eq(titles.id, request.params.id));
      if (!title) throw errors.notFound('Title');
      const queued = await app.services.markers.redetect(title.id);
      const actor = actorOf(request);
      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.title.markers_detect',
        targetType: 'title',
        targetId: title.id,
        ip: actor.ip,
        meta: { episodes: queued },
      });
      return { queued };
    },
  );
};
