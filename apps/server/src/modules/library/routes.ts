import { opendir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { and, asc, count, eq, gt, ilike, inArray, isNotNull, isNull, max, ne, not, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AdminMediaFile,
  AssignMediaFileRequest,
  CreateLibraryRequest,
  FsBrowseQuery,
  FsBrowseResponse,
  Library,
  LibraryList,
  LibraryParams,
  MediaFileListQuery,
  MediaFilePage,
  MediaFileParams,
  OkResponse,
  ParsedMediaInfo,
  ScanLibraryRequest,
  ScanStatusList,
  UpdateLibraryRequest,
  type FsEntry,
} from '@viaucloudy/contracts';
import type { DbOrTx } from '../../db/client';
import { episodes, libraries, mediaFiles, playbackSessions, seasons, titles } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isIgnoredDirName, isIgnoredFileName, isVideoFile } from './parser';
import { checkDirectoryInRoots, existingRoots, isInside, PATH_CHECK_MESSAGES, realInsideRoots, type RootPair } from './paths';
import { mapLimit, METADATA_REFRESH_JOB } from './scanner';
import type { LibraryServiceImpl } from './service';

export interface LibraryRoutesOptions {
  service: LibraryServiceImpl;
  /** Re-reads libraries and (re)starts/stops filesystem watchers. */
  syncWatchers: () => Promise<void>;
}

type LibraryRow = typeof libraries.$inferSelect;

const presentFileExists = () =>
  sql`exists (select 1 from ${mediaFiles} where ${mediaFiles.titleId} = ${titles.id} and ${mediaFiles.isMissing} = false)`;

/** Hides titles (of `titleIds`) that no longer have a present file (after manual re-assignment / ignore). */
export async function hideTitlesWithoutFiles(db: DbOrTx, titleIds: string[]): Promise<void> {
  if (!titleIds.length) return;
  await db
    .update(titles)
    .set({ isHidden: true })
    .where(and(inArray(titles.id, titleIds), eq(titles.isHidden, false), not(presentFileExists())));
}

/** Counts video files directly inside `dir` (folder browser). */
async function countVideos(dir: string): Promise<number> {
  let n = 0;
  try {
    for await (const e of await opendir(dir)) {
      if ((e.isFile() || e.isSymbolicLink()) && isVideoFile(e.name) && !isIgnoredFileName(e.name)) n++;
    }
  } catch {
    /* unreadable */
  }
  return n;
}

const libraryRoutes: FastifyPluginAsyncZod<LibraryRoutesOptions> = async (app, opts) => {
  const { service, syncWatchers } = opts;
  const admin = [app.authenticate, app.requireAdmin];

  // ---- helpers ------------------------------------------------------------------------------------------

  /** Libraries with counts (2 grouped queries, no N+1) and live scan status. */
  async function loadLibraries(ids?: string[]): Promise<Library[]> {
    const where = ids ? inArray(libraries.id, ids) : undefined;
    const rows = await app.db.select().from(libraries).where(where).orderBy(asc(libraries.sortOrder), asc(libraries.name));
    if (!rows.length) return [];
    const libIds = rows.map((r) => r.id);
    const [titleCounts, fileCounts] = await Promise.all([
      app.db
        .select({
          libraryId: titles.libraryId,
          titleCount: count(),
          unmatchedTitles: sql<number>`count(*) filter (where ${titles.metadataStatus} = 'unmatched')`.mapWith(Number),
        })
        .from(titles)
        .where(inArray(titles.libraryId, libIds))
        .groupBy(titles.libraryId),
      app.db
        .select({
          libraryId: mediaFiles.libraryId,
          fileCount: sql<number>`count(*) filter (where ${mediaFiles.isMissing} = false and ${mediaFiles.matchStatus} <> 'ignored')`.mapWith(Number),
          unmatched: sql<number>`count(*) filter (where ${mediaFiles.isMissing} = false and ${mediaFiles.matchStatus} = 'unmatched')`.mapWith(Number),
          missing: sql<number>`count(*) filter (where ${mediaFiles.isMissing})`.mapWith(Number),
          totalSize: sql<number>`coalesce(sum(${mediaFiles.sizeBytes}) filter (where ${mediaFiles.isMissing} = false and ${mediaFiles.matchStatus} <> 'ignored'), 0)`.mapWith(Number),
        })
        .from(mediaFiles)
        .where(inArray(mediaFiles.libraryId, libIds))
        .groupBy(mediaFiles.libraryId),
    ]);
    const tc = new Map(titleCounts.map((r) => [r.libraryId, r]));
    const fc = new Map(fileCounts.map((r) => [r.libraryId, r]));
    return rows.map((r) => serializeLibrary(r, tc.get(r.id), fc.get(r.id)));
  }

  function serializeLibrary(
    r: LibraryRow,
    t: { titleCount: number; unmatchedTitles: number } | undefined,
    f: { fileCount: number; unmatched: number; missing: number; totalSize: number } | undefined,
  ): Library {
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      paths: r.paths,
      metadataProvider: r.metadataProvider,
      language: r.language,
      country: r.country,
      isEnabled: r.isEnabled,
      watchForChanges: r.watchForChanges,
      scanIntervalMinutes: r.scanIntervalMinutes,
      sortOrder: r.sortOrder,
      lastScanStartedAt: r.lastScanStartedAt?.toISOString() ?? null,
      lastScanCompletedAt: r.lastScanCompletedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      titleCount: Number(t?.titleCount ?? 0),
      unmatchedTitleCount: t?.unmatchedTitles ?? 0,
      fileCount: f?.fileCount ?? 0,
      unmatchedCount: f?.unmatched ?? 0,
      missingCount: f?.missing ?? 0,
      totalSizeBytes: f?.totalSize ?? 0,
      scan: service.statusOf(r.id),
    };
  }

  async function getLibraryOr404(id: string): Promise<LibraryRow> {
    const row = await app.db.query.libraries.findFirst({ where: eq(libraries.id, id) });
    if (!row) throw errors.notFound('Library');
    return row;
  }

  /**
   * Validates library paths: inside MEDIA_ROOTS (realpath), existing directories, not nested in each other and
   * not overlapping another library (a file must belong to exactly one library). Overlaps are checked on the
   * logical paths *and* on their realpaths, so a symlinked alias of another library's folder is refused too.
   */
  async function validatePaths(inputs: string[], selfId: string | null): Promise<string[]> {
    const out: Array<{ path: string; real: string }> = [];
    const overlaps = (a: { path: string; real: string }, b: { path: string; real: string }) =>
      isInside(a.path, b.path) || isInside(b.path, a.path) || isInside(a.real, b.real) || isInside(b.real, a.real);
    for (const input of inputs) {
      const check = await checkDirectoryInRoots(input, app.config.mediaRoots);
      if (!check.ok) {
        throw errors.badRequest(`${input}: ${PATH_CHECK_MESSAGES[check.reason]}`, { path: input, reason: check.reason });
      }
      if (out.some((o) => o.path === check.path)) continue;
      const nested = out.find((o) => overlaps(o, check));
      if (nested) throw errors.badRequest(`${input} overlaps ${nested.path}`, { path: input, reason: 'nested' });
      out.push({ path: check.path, real: check.real });
    }
    const others = await app.db
      .select({ id: libraries.id, name: libraries.name, paths: libraries.paths })
      .from(libraries)
      .where(selfId ? ne(libraries.id, selfId) : undefined);
    // Realpaths of the other libraries' folders (best effort: an unmounted folder only compares logically).
    const otherPaths = await Promise.all(
      others.flatMap((o) =>
        o.paths.map(async (p) => ({ name: o.name, path: p, real: await realpath(p).catch(() => p) })),
      ),
    );
    for (const p of out) {
      const clash = otherPaths.find((o) => overlaps(p, o));
      if (clash) throw errors.conflict(`${p.path} overlaps the paths of library "${clash.name}"`);
    }
    return out.map((o) => o.path);
  }

  /**
   * After a library's paths changed: flags its files outside the new paths missing right away (instead of at
   * its next scan) so that a library now holding that folder can take the rows over on its first scan, and
   * hides the titles left without files. Runs inside the PATCH transaction.
   */
  async function orphanFilesOutside(tx: DbOrTx, libraryId: string, paths: string[]): Promise<void> {
    const under = sql.join(
      paths.map((p) => sql`(${mediaFiles.path} = ${p} or starts_with(${mediaFiles.path}, ${p.endsWith('/') ? p : `${p}/`}))`),
      sql` or `,
    );
    const orphaned = await tx
      .update(mediaFiles)
      .set({ isMissing: true })
      .where(and(eq(mediaFiles.libraryId, libraryId), eq(mediaFiles.isMissing, false), not(sql`(${under})`)))
      .returning({ titleId: mediaFiles.titleId });
    await hideTitlesWithoutFiles(tx, [...new Set(orphaned.flatMap((r) => (r.titleId ? [r.titleId] : [])))]);
  }

  const audit = (request: { auth: { userId: string } | null; ip: string }, action: string, targetId: string, meta?: Record<string, unknown>) =>
    app.services.audit.record({
      actorUserId: request.auth?.userId ?? null,
      action,
      targetType: action.startsWith('media_file') ? 'media_file' : 'library',
      targetId,
      ip: request.ip,
      meta,
    });

  const safeSyncWatchers = async () => {
    try {
      await syncWatchers();
    } catch (err) {
      app.log.warn({ err }, 'failed to update library watchers');
    }
  };

  // ---- libraries ----------------------------------------------------------------------------------------

  app.get('/admin/libraries', { schema: { response: { 200: LibraryList } }, onRequest: admin }, async () => loadLibraries());

  app.get(
    '/admin/libraries/scan-status',
    { schema: { response: { 200: ScanStatusList } }, onRequest: admin },
    async () => {
      const rows = await app.db
        .select({ id: libraries.id })
        .from(libraries)
        .orderBy(asc(libraries.sortOrder), asc(libraries.name));
      return rows.map((r) => service.statusOf(r.id));
    },
  );

  app.post('/admin/libraries/scan-all', { schema: { response: { 200: OkResponse } }, onRequest: admin }, async (request) => {
    const rows = await app.db.select({ id: libraries.id }).from(libraries).where(eq(libraries.isEnabled, true));
    for (const r of rows) await service.requestScan(r.id);
    await audit(request, 'library.scan_all', 'all', { libraries: rows.length });
    return { ok: true as const };
  });

  app.get(
    '/admin/libraries/:id',
    { schema: { params: LibraryParams, response: { 200: Library } }, onRequest: admin },
    async (request) => {
      const [lib] = await loadLibraries([request.params.id]);
      if (!lib) throw errors.notFound('Library');
      return lib;
    },
  );

  app.post(
    '/admin/libraries',
    { schema: { body: CreateLibraryRequest, response: { 200: Library } }, onRequest: admin },
    async (request) => {
      const body = request.body;
      const paths = await validatePaths(body.paths, null);
      const [language, country] = await Promise.all([
        body.language ? Promise.resolve(body.language) : app.services.settings.get('metadata.language'),
        body.country ? Promise.resolve(body.country) : app.services.settings.get('metadata.country'),
      ]);
      const [{ maxSort } = { maxSort: null }] = await app.db.select({ maxSort: max(libraries.sortOrder) }).from(libraries);
      const [row] = await app.db
        .insert(libraries)
        .values({
          name: body.name,
          type: body.type,
          paths,
          metadataProvider: body.metadataProvider ?? (body.type === 'movies' ? 'tmdb' : 'tvdb'),
          language,
          country: country.toUpperCase(),
          scanIntervalMinutes: body.scanIntervalMinutes ?? 360,
          watchForChanges: body.watchForChanges ?? true,
          isEnabled: body.isEnabled ?? true,
          sortOrder: (maxSort ?? -1) + 1,
        })
        .returning();
      await audit(request, 'library.create', row!.id, { name: row!.name, type: row!.type, paths });
      await service.requestScan(row!.id);
      await safeSyncWatchers();
      return (await loadLibraries([row!.id]))[0]!;
    },
  );

  app.patch(
    '/admin/libraries/:id',
    { schema: { params: LibraryParams, body: UpdateLibraryRequest, response: { 200: Library } }, onRequest: admin },
    async (request) => {
      const current = await getLibraryOr404(request.params.id);
      const body = request.body;
      const patch: Partial<typeof libraries.$inferInsert> = {};
      let pathsChanged = false;
      if (body.paths) {
        const paths = await validatePaths(body.paths, current.id);
        pathsChanged = [...paths].sort().join('\0') !== [...current.paths].sort().join('\0');
        patch.paths = paths;
      }
      if (body.name !== undefined) patch.name = body.name;
      if (body.metadataProvider !== undefined) patch.metadataProvider = body.metadataProvider;
      if (body.language !== undefined) patch.language = body.language;
      if (body.country !== undefined) patch.country = body.country.toUpperCase();
      if (body.scanIntervalMinutes !== undefined) patch.scanIntervalMinutes = body.scanIntervalMinutes;
      if (body.watchForChanges !== undefined) patch.watchForChanges = body.watchForChanges;
      if (body.isEnabled !== undefined) patch.isEnabled = body.isEnabled;
      if (body.sortOrder !== undefined) patch.sortOrder = body.sortOrder;
      if (Object.keys(patch).length) {
        await app.db.transaction(async (tx) => {
          await tx.update(libraries).set(patch).where(eq(libraries.id, current.id));
          if (pathsChanged && patch.paths) await orphanFilesOutside(tx, current.id, patch.paths);
        });
        await audit(request, 'library.update', current.id, { fields: Object.keys(patch) });
      }
      const enabledNow = body.isEnabled ?? current.isEnabled;
      if (enabledNow && (pathsChanged || (body.isEnabled === true && !current.isEnabled))) await service.requestScan(current.id);
      if (patch.paths || patch.isEnabled !== undefined || patch.watchForChanges !== undefined) await safeSyncWatchers();
      return (await loadLibraries([current.id]))[0]!;
    },
  );

  app.delete(
    '/admin/libraries/:id',
    { schema: { params: LibraryParams, response: { 200: OkResponse } }, onRequest: admin },
    async (request) => {
      const lib = await getLibraryOr404(request.params.id);
      // Stop streams of titles in this library first (best effort): their rows disappear with the library.
      try {
        const active = await app.db
          .select({ id: playbackSessions.id })
          .from(playbackSessions)
          .innerJoin(titles, eq(titles.id, playbackSessions.titleId))
          .where(and(eq(titles.libraryId, lib.id), isNull(playbackSessions.endedAt)));
        for (const s of active) await app.services.playback.stopSession(s.id, 'library_deleted');
      } catch (err) {
        request.log.warn({ err, libraryId: lib.id }, 'failed to stop streams of a deleted library');
      }
      service.forget(lib.id);
      // Cascades to titles, seasons, episodes, media files, subtitles, plan links. Files on disk are untouched.
      await app.db.delete(libraries).where(eq(libraries.id, lib.id));
      app.services.entitlements.invalidate();
      await audit(request, 'library.delete', lib.id, { name: lib.name });
      await safeSyncWatchers();
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/libraries/:id/scan',
    { schema: { params: LibraryParams, body: ScanLibraryRequest, response: { 200: OkResponse } }, onRequest: admin },
    async (request) => {
      const lib = await getLibraryOr404(request.params.id);
      const full = request.body?.full ?? false;
      await service.requestScan(lib.id, { full });
      await audit(request, 'library.scan', lib.id, { full });
      return { ok: true as const };
    },
  );

  // ---- folder browser -----------------------------------------------------------------------------------

  app.get(
    '/admin/fs/browse',
    { schema: { querystring: FsBrowseQuery, response: { 200: FsBrowseResponse } }, onRequest: admin },
    async (request) => {
      const roots = await existingRoots(app.config.mediaRoots);
      const rootPaths = roots.map((r) => r.root);
      const input = request.query.path?.trim();
      if (!input) {
        const entries: FsEntry[] = [];
        await mapLimit(rootPaths, 4, async (root, i) => {
          entries[i] = { name: root, path: root, isDirectory: true, mediaFileCount: await countVideos(root) };
        });
        return { path: null, parent: null, roots: rootPaths, entries, mediaFileCount: 0 };
      }
      const check = await checkDirectoryInRoots(input, app.config.mediaRoots);
      if (!check.ok) {
        const message = PATH_CHECK_MESSAGES[check.reason];
        if (check.reason === 'outside_roots') throw errors.forbidden(message);
        if (check.reason === 'not_found') throw errors.notFound('Folder');
        throw errors.badRequest(message, { path: input, reason: check.reason });
      }
      const dirs = await listSubdirectories(check.path, roots);
      const entries: FsEntry[] = new Array(dirs.length);
      await mapLimit(dirs, 8, async (d, i) => {
        entries[i] = { name: d.name, path: d.path, isDirectory: true, mediaFileCount: await countVideos(d.path) };
      });
      return {
        path: check.path,
        parent: rootPaths.includes(check.path) ? null : path.dirname(check.path),
        roots: rootPaths,
        entries,
        mediaFileCount: await countVideos(check.path),
      };
    },
  );

  // ---- media files --------------------------------------------------------------------------------------

  app.get(
    '/admin/media-files',
    { schema: { querystring: MediaFileListQuery, response: { 200: MediaFilePage } }, onRequest: admin },
    async (request) => {
      const q = request.query;
      const conds: SQL[] = [];
      switch (q.status) {
        case 'unmatched':
          conds.push(eq(mediaFiles.matchStatus, 'unmatched'), eq(mediaFiles.isMissing, false));
          break;
        case 'missing':
          conds.push(eq(mediaFiles.isMissing, true));
          break;
        case 'ignored':
          conds.push(eq(mediaFiles.matchStatus, 'ignored'));
          break;
        case 'matched':
          conds.push(eq(mediaFiles.matchStatus, 'matched'), eq(mediaFiles.isMissing, false));
          break;
        case 'probe_failed':
          conds.push(isNotNull(mediaFiles.probeError));
          break;
        default:
          break;
      }
      if (q.libraryId) conds.push(eq(mediaFiles.libraryId, q.libraryId));
      if (q.q) conds.push(ilike(mediaFiles.path, `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
      if (q.cursor) {
        const after = decodeCursor(q.cursor);
        if (after === null) throw errors.badRequest('Invalid cursor');
        conds.push(gt(mediaFiles.path, after));
      }
      const rows = await app.db
        .select({
          file: {
            id: mediaFiles.id,
            path: mediaFiles.path,
            libraryId: mediaFiles.libraryId,
            sizeBytes: mediaFiles.sizeBytes,
            durationMs: mediaFiles.durationMs,
            container: mediaFiles.container,
            videoCodec: mediaFiles.videoCodec,
            width: mediaFiles.width,
            height: mediaFiles.height,
            hdr: mediaFiles.hdr,
            edition: mediaFiles.edition,
            matchStatus: mediaFiles.matchStatus,
            isMissing: mediaFiles.isMissing,
            probeError: mediaFiles.probeError,
            titleId: mediaFiles.titleId,
            episodeId: mediaFiles.episodeId,
            parsedInfo: mediaFiles.parsedInfo,
            addedAt: mediaFiles.addedAt,
            updatedAt: mediaFiles.updatedAt,
          },
          titleName: titles.title,
          titleType: titles.type,
          titleYear: titles.year,
          episodeSeason: episodes.seasonNumber,
          episodeNumber: episodes.episodeNumber,
          episodeName: episodes.name,
        })
        .from(mediaFiles)
        .leftJoin(titles, eq(titles.id, mediaFiles.titleId))
        .leftJoin(episodes, eq(episodes.id, mediaFiles.episodeId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(asc(mediaFiles.path))
        .limit(q.limit + 1);
      const hasMore = rows.length > q.limit;
      const page = rows.slice(0, q.limit);
      const items: AdminMediaFile[] = page.map(({ file: { parsedInfo, ...file }, ...r }) => {
        const parsed = ParsedMediaInfo.safeParse(parsedInfo ?? {});
        return {
          ...file,
          addedAt: file.addedAt.toISOString(),
          updatedAt: file.updatedAt.toISOString(),
          parsed: parsed.success ? parsed.data : {},
          title:
            file.titleId && r.titleName !== null && r.titleType !== null
              ? { id: file.titleId, title: r.titleName, type: r.titleType, year: r.titleYear }
              : null,
          episode:
            file.episodeId && r.episodeSeason !== null && r.episodeNumber !== null
              ? { id: file.episodeId, seasonNumber: r.episodeSeason, episodeNumber: r.episodeNumber, name: r.episodeName ?? '' }
              : null,
        };
      });
      return { items, nextCursor: hasMore ? encodeCursor(page[page.length - 1]!.file.path) : null };
    },
  );

  app.post(
    '/admin/media-files/:id/assign',
    { schema: { params: MediaFileParams, body: AssignMediaFileRequest, response: { 200: OkResponse } }, onRequest: admin },
    async (request) => {
      const { titleId, seasonNumber, episodeNumber } = request.body;
      const result = await app.db.transaction(async (tx) => {
        const [file] = await tx.select().from(mediaFiles).where(eq(mediaFiles.id, request.params.id)).for('update');
        if (!file) throw errors.notFound('Media file');
        const [title] = await tx.select().from(titles).where(eq(titles.id, titleId)).for('update');
        if (!title) throw errors.notFound('Title');
        if (title.libraryId !== file.libraryId) throw errors.badRequest('The title belongs to another library');

        let episodeId: string | null = null;
        let createdEpisode = false;
        if (title.type === 'movie') {
          if (seasonNumber !== undefined || episodeNumber !== undefined) {
            throw errors.badRequest('seasonNumber/episodeNumber only apply to shows');
          }
        } else {
          if (seasonNumber === undefined || episodeNumber === undefined) {
            throw errors.badRequest('seasonNumber and episodeNumber are required when assigning to a show');
          }
          await tx
            .insert(seasons)
            .values({ titleId: title.id, seasonNumber, name: seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}` })
            .onConflictDoNothing();
          const [season] = await tx
            .select({ id: seasons.id })
            .from(seasons)
            .where(and(eq(seasons.titleId, title.id), eq(seasons.seasonNumber, seasonNumber)));
          const inserted = await tx
            .insert(episodes)
            .values({ titleId: title.id, seasonId: season!.id, seasonNumber, episodeNumber, name: `Episode ${episodeNumber}` })
            .onConflictDoNothing()
            .returning({ id: episodes.id });
          createdEpisode = inserted.length > 0;
          const [ep] = await tx
            .select({ id: episodes.id })
            .from(episodes)
            .where(and(eq(episodes.titleId, title.id), eq(episodes.seasonNumber, seasonNumber), eq(episodes.episodeNumber, episodeNumber)));
          episodeId = ep!.id;
        }

        // Was the title hidden only because it had no files? Then this file brings it back.
        const [hadFiles] = await tx
          .select({ n: count() })
          .from(mediaFiles)
          .where(and(eq(mediaFiles.titleId, title.id), eq(mediaFiles.isMissing, false)));
        const parsed = (file.parsedInfo ?? {}) as Record<string, unknown>;
        await tx
          .update(mediaFiles)
          .set({
            titleId: title.id,
            episodeId,
            matchStatus: 'matched',
            parsedInfo: {
              ...parsed,
              manual: true,
              ...(seasonNumber !== undefined ? { seasonNumber, episodeNumbers: [episodeNumber!] } : {}),
            },
          })
          .where(eq(mediaFiles.id, file.id));
        // A playable file (present, probed without error) newly linked to this title makes it "recently added";
        // a missing or unreadable one changes nothing — the catalog does not offer it (see mediaFilePlayable).
        const titlePatch: Partial<typeof titles.$inferInsert> = {};
        if (!file.isMissing && file.probeError === null && file.titleId !== title.id) titlePatch.lastMediaAddedAt = new Date();
        if (title.isHidden && Number(hadFiles?.n ?? 0) === 0 && !file.isMissing) titlePatch.isHidden = false;
        if (Object.keys(titlePatch).length) await tx.update(titles).set(titlePatch).where(eq(titles.id, title.id));
        if (file.titleId && file.titleId !== title.id) await hideTitlesWithoutFiles(tx, [file.titleId]);
        return { file, title, createdEpisode };
      });

      if (result.createdEpisode) {
        try {
          await app.services.jobs.enqueue(METADATA_REFRESH_JOB, { titleId: result.title.id }, { singletonKey: result.title.id });
        } catch (err) {
          request.log.warn({ err }, 'could not queue metadata refresh');
        }
      }
      await audit(request, 'media_file.assign', result.file.id, {
        path: result.file.path,
        titleId: result.title.id,
        previousTitleId: result.file.titleId,
        seasonNumber,
        episodeNumber,
      });
      return { ok: true as const };
    },
  );

  app.post(
    '/admin/media-files/:id/ignore',
    { schema: { params: MediaFileParams, response: { 200: OkResponse } }, onRequest: admin },
    async (request) => {
      const file = await app.db.transaction(async (tx) => {
        const [row] = await tx.select().from(mediaFiles).where(eq(mediaFiles.id, request.params.id)).for('update');
        if (!row) throw errors.notFound('Media file');
        await tx
          .update(mediaFiles)
          .set({ matchStatus: 'ignored', titleId: null, episodeId: null })
          .where(eq(mediaFiles.id, row.id));
        if (row.titleId) await hideTitlesWithoutFiles(tx, [row.titleId]);
        return row;
      });
      await audit(request, 'media_file.ignore', file.id, { path: file.path, previousTitleId: file.titleId });
      return { ok: true as const };
    },
  );
};

/** Sub-directories of `dir` for the folder picker (symlinked dirs only when they stay inside MEDIA_ROOTS). */
async function listSubdirectories(dir: string, roots: RootPair[]): Promise<Array<{ name: string; path: string }>> {
  const out: Array<{ name: string; path: string }> = [];
  let handle;
  try {
    handle = await opendir(dir);
  } catch (err) {
    throw errors.badRequest(`Folder cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
  }
  for await (const e of handle) {
    if (isIgnoredDirName(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push({ name: e.name, path: full });
    else if (e.isSymbolicLink()) {
      try {
        const real = await realpath(full);
        if (realInsideRoots(real, roots) && (await stat(real)).isDirectory()) out.push({ name: e.name, path: full });
      } catch {
        /* dangling link */
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

const encodeCursor = (p: string) => Buffer.from(p, 'utf8').toString('base64url');
function decodeCursor(c: string): string | null {
  try {
    const s = Buffer.from(c, 'base64url').toString('utf8');
    return s.startsWith('/') ? s : null;
  } catch {
    return null;
  }
}

export default libraryRoutes;
