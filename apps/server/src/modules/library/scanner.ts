import path from 'node:path';
import { and, eq, inArray, ne, not, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { ParsedMediaInfo } from '@viaucloudy/contracts';
import type { AppConfig } from '../../config';
import type { Db } from '../../db/client';
import { episodes, externalSubtitles, libraries, mediaFiles, seasons, titles } from '../../db/schema';
import type { JobQueue } from '../../services/jobs';
import type { ScanSummary } from '../../services/types';
import { sortTitle } from './parser';
import { checkDirectoryInRoots, existingRoots, isInside } from './paths';
import { planMovies, planShows, toParsedInfo, type PlannedFile } from './planner';
import type { ProbeResult, Prober } from './probe';
import { indexSubsFolders, matchSidecarSubtitles } from './subtitles';
import { libraryRootFor, walkLibraryPath, type FoundVideo } from './walker';

export const METADATA_REFRESH_JOB = 'metadata.refresh-title';

export interface ScannerDeps {
  db: Db;
  config: AppConfig;
  jobs: JobQueue;
  log: FastifyBaseLogger;
  prober: Prober;
  /** Parallel ffprobe processes (NAS CPUs are small). */
  probeConcurrency?: number;
}

export interface ScanHooks {
  /** Progress callback: folder/file being processed and 0..1 progress (null while walking). */
  onProgress?: (currentPath: string | null, progress: number | null) => void;
  /** Polled between steps; a true result aborts the scan (library deleted / app closing). */
  shouldAbort?: () => boolean;
}

export class ScanAbortedError extends Error {
  override name = 'ScanAbortedError';
  constructor(
    message: string,
    /** `not_found`: the library no longer exists; `aborted`: deleted mid-scan or the app is closing. */
    readonly reason: 'not_found' | 'aborted' = 'aborted',
  ) {
    super(message);
  }
}

type MediaRow = Pick<
  typeof mediaFiles.$inferSelect,
  | 'id'
  | 'path'
  | 'sizeBytes'
  | 'mtimeMs'
  | 'isMissing'
  | 'matchStatus'
  | 'probeError'
  | 'titleId'
  | 'episodeId'
  | 'parsedInfo'
  | 'edition'
>;

const CHUNK = 500;

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const probeColumns = (p: ProbeResult) => ({
  container: p.container,
  durationMs: p.durationMs,
  bitrate: p.bitrate,
  videoCodec: p.videoCodec,
  videoProfile: p.videoProfile,
  videoBitDepth: p.videoBitDepth,
  width: p.width,
  height: p.height,
  frameRate: p.frameRate,
  hdr: p.hdr,
  audioStreams: p.audioStreams,
  subtitleStreams: p.subtitleStreams,
  probeError: null,
});

/**
 * ON CONFLICT DO UPDATE assignments when a scan takes over another library's missing row at the same path:
 * everything describing the file comes from the new insert (`excluded`), links and parse results are reset.
 */
const TAKEOVER_SET = {
  libraryId: sql`excluded.library_id`,
  titleId: null,
  episodeId: null,
  sizeBytes: sql`excluded.size_bytes`,
  mtimeMs: sql`excluded.mtime_ms`,
  container: sql`excluded.container`,
  durationMs: sql`excluded.duration_ms`,
  bitrate: sql`excluded.bitrate`,
  videoCodec: sql`excluded.video_codec`,
  videoProfile: sql`excluded.video_profile`,
  videoBitDepth: sql`excluded.video_bit_depth`,
  width: sql`excluded.width`,
  height: sql`excluded.height`,
  frameRate: sql`excluded.frame_rate`,
  hdr: sql`excluded.hdr`,
  audioStreams: sql`excluded.audio_streams`,
  subtitleStreams: sql`excluded.subtitle_streams`,
  edition: null,
  parsedInfo: sql`'{}'::jsonb`,
  matchStatus: sql`excluded.match_status`,
  probeError: sql`excluded.probe_error`,
  isMissing: false,
  addedAt: sql`now()`,
  updatedAt: sql`now()`,
} satisfies Partial<Record<keyof typeof mediaFiles.$inferInsert, unknown>>;

const signature = (size: number, mtimeMs: number) => `${size}:${mtimeMs}`;
const isManual = (info: Record<string, unknown> | null | undefined) => info?.manual === true;

/** Stable JSON for change detection of parsed_info. */
function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : val,
  );
}

/** EXISTS (a present file linked to the title) — used to hide/unhide titles. */
const titleHasPresentFile = () =>
  sql`exists (select 1 from ${mediaFiles} where ${mediaFiles.titleId} = ${titles.id} and ${mediaFiles.isMissing} = false)`;

/**
 * One scan of one library. Steps: walk → detect new/changed/moved/missing files → ffprobe (concurrency 3,
 * written in batches so an interrupted first scan keeps its progress) → group into titles / seasons /
 * episodes → link files → sidecar subtitles → hide/unhide titles → queue metadata refreshes.
 *
 * Safety: a library path that is unreachable, or empty while the database knows files under it (an
 * unmounted NAS share), is skipped entirely — its files are never flagged missing.
 */
export async function runLibraryScan(
  deps: ScannerDeps,
  libraryId: string,
  opts: { full?: boolean } = {},
  hooks: ScanHooks = {},
): Promise<ScanSummary> {
  const { db, log } = deps;
  const started = Date.now();
  const abortIfNeeded = () => {
    if (hooks.shouldAbort?.()) throw new ScanAbortedError('Scan aborted');
  };
  const progress = (p: string | null, v: number | null) => hooks.onProgress?.(p, v);

  const lib = await db.query.libraries.findFirst({ where: eq(libraries.id, libraryId) });
  if (!lib) throw new ScanAbortedError('Library not found', 'not_found');
  await db.update(libraries).set({ lastScanStartedAt: new Date() }).where(eq(libraries.id, lib.id));

  const summary: ScanSummary = {
    libraryId,
    filesSeen: 0,
    filesAdded: 0,
    filesUpdated: 0,
    filesMissing: 0,
    titlesAdded: 0,
    errors: 0,
    durationMs: 0,
  };

  // ---- 1. Existing rows + walk -------------------------------------------------------------------------
  const existing: MediaRow[] = await db
    .select({
      id: mediaFiles.id,
      path: mediaFiles.path,
      sizeBytes: mediaFiles.sizeBytes,
      mtimeMs: mediaFiles.mtimeMs,
      isMissing: mediaFiles.isMissing,
      matchStatus: mediaFiles.matchStatus,
      probeError: mediaFiles.probeError,
      titleId: mediaFiles.titleId,
      episodeId: mediaFiles.episodeId,
      parsedInfo: mediaFiles.parsedInfo,
      edition: mediaFiles.edition,
    })
    .from(mediaFiles)
    .where(eq(mediaFiles.libraryId, lib.id));
  // Snapshot (before any write) of titles hidden because they had no present files: they are unhidden when
  // files come back. Admin-hidden titles that still have files are never touched.
  const hiddenEmpty = await db
    .select({ id: titles.id })
    .from(titles)
    .where(and(eq(titles.libraryId, lib.id), eq(titles.isHidden, true), not(titleHasPresentFile())));

  const roots = await existingRoots(deps.config.mediaRoots);
  const found = new Map<string, FoundVideo>();
  const subtitlesByDir = new Map<string, string[]>();
  const videosByDir = new Map<string, string[]>();
  const reachable: string[] = [];
  for (const libPath of lib.paths) {
    abortIfNeeded();
    const check = await checkDirectoryInRoots(libPath, deps.config.mediaRoots);
    if (!check.ok) {
      summary.errors++;
      log.warn({ libraryId, path: libPath, reason: check.reason }, 'library path unavailable; skipping it');
      continue;
    }
    const res = await walkLibraryPath(check.path, {
      roots,
      onDirectory: (d) => progress(d, null),
      shouldAbort: hooks.shouldAbort,
    });
    abortIfNeeded();
    const knownPresent = existing.some((r) => !r.isMissing && isInside(r.path, check.path));
    if (res.rootEntryCount === 0 && knownPresent) {
      summary.errors++;
      log.warn({ libraryId, path: libPath }, 'library path is empty but files were indexed before (unmounted share?); skipping it');
      continue;
    }
    if (res.errors.length) {
      summary.errors += res.errors.length;
      log.warn({ libraryId, errors: res.errors.slice(0, 20) }, 'errors while walking library path');
    }
    reachable.push(check.path);
    for (const v of res.videos) found.set(v.path, v);
    for (const [d, list] of res.subtitlesByDir) subtitlesByDir.set(d, list);
    for (const [d, list] of res.videosByDir) videosByDir.set(d, list);
  }

  // ---- 2. Classify: unchanged / changed / restored / moved / new / vanished ---------------------------------
  const byPath = new Map(existing.map((r) => [r.path, r]));
  const seen = new Set<string>();
  const toProbe: Array<{ file: FoundVideo; row: MediaRow | null }> = [];
  const updatedIds = new Set<string>();
  const restoredIds = new Set<string>();
  let newFiles: FoundVideo[] = [];
  for (const f of found.values()) {
    const row = byPath.get(f.path);
    if (!row) {
      newFiles.push(f);
      continue;
    }
    seen.add(row.id);
    const changed = row.sizeBytes !== f.sizeBytes || row.mtimeMs !== f.mtimeMs;
    if (changed || opts.full) toProbe.push({ file: f, row });
    if (changed) updatedIds.add(row.id);
    if (row.isMissing) restoredIds.add(row.id);
  }

  // `media_files.path` is unique across libraries. A path indexed by another library means a folder was moved
  // from that library to this one (PATCH paths, then create/patch this one): rows the other library already
  // flags missing are taken over when inserting (step 3). Rows it still considers present can only come from
  // overlapping paths (refused by the API) — they stay where they are and are not probed again here.
  const foreignMissing = new Set<string>();
  if (newFiles.length) {
    const foreignPresent = new Set<string>();
    for (const paths of chunks(newFiles.map((f) => f.path))) {
      const rows = await db
        .select({ path: mediaFiles.path, isMissing: mediaFiles.isMissing })
        .from(mediaFiles)
        .where(and(inArray(mediaFiles.path, paths), ne(mediaFiles.libraryId, lib.id)));
      for (const r of rows) (r.isMissing ? foreignMissing : foreignPresent).add(r.path);
    }
    if (foreignPresent.size) {
      log.warn(
        { libraryId, count: foreignPresent.size, sample: [...foreignPresent].slice(0, 5) },
        'files already belong to another library (overlapping paths); skipping them',
      );
      newFiles = newFiles.filter((f) => !foreignPresent.has(f.path));
      for (const p of foreignPresent) found.delete(p);
    }
  }
  summary.filesSeen = found.size;
  const underReachable = (p: string) => reachable.some((r) => isInside(p, r));
  const vanished = existing.filter(
    (r) => !seen.has(r.id) && (underReachable(r.path) || libraryRootFor(r.path, lib.paths) === null),
  );

  // Move/rename detection: same size + mtime, unique on both sides → keep the row (ids, links, history).
  const moves: Array<{ row: MediaRow; file: FoundVideo }> = [];
  {
    const vanishedBySig = new Map<string, MediaRow[]>();
    for (const r of vanished) {
      const k = signature(r.sizeBytes, r.mtimeMs);
      vanishedBySig.set(k, [...(vanishedBySig.get(k) ?? []), r]);
    }
    const newBySig = new Map<string, FoundVideo[]>();
    for (const f of newFiles) {
      if (foreignMissing.has(f.path)) continue; // its path is taken (by another library's row): no move target
      const k = signature(f.sizeBytes, f.mtimeMs);
      newBySig.set(k, [...(newBySig.get(k) ?? []), f]);
    }
    const moved = new Set<string>();
    for (const [k, files] of newBySig) {
      const rows = vanishedBySig.get(k);
      if (files.length === 1 && rows?.length === 1) {
        moves.push({ row: rows[0]!, file: files[0]! });
        moved.add(files[0]!.path);
        seen.add(rows[0]!.id);
      }
    }
    newFiles = newFiles.filter((f) => !moved.has(f.path));
  }
  for (const { row, file } of moves) {
    await db
      .update(mediaFiles)
      .set({ path: file.path, isMissing: false })
      .where(eq(mediaFiles.id, row.id));
    byPath.delete(row.path);
    row.path = file.path;
    row.isMissing = false;
    byPath.set(file.path, row);
    updatedIds.add(row.id);
    if (opts.full) toProbe.push({ file, row });
  }
  abortIfNeeded();

  // ---- 3. Probe (new + changed), persisted in batches ----------------------------------------------------
  for (const f of newFiles) toProbe.push({ file: f, row: null });
  const insertedIds = new Set<string>();
  /** Known files that failed to probe before and probed fine now: newly playable, like a new file. */
  const recoveredIds = new Set<string>();
  const pendingInserts: Array<typeof mediaFiles.$inferInsert> = [];
  const pendingUpdates: Array<{ id: string; values: Partial<typeof mediaFiles.$inferInsert> }> = [];
  const flush = async () => {
    const inserts = pendingInserts.splice(0);
    const updates = pendingUpdates.splice(0);
    if (inserts.length) {
      // ON CONFLICT (path owned by another library): take the row over when that library flags it missing
      // (folder moved between libraries) — same id, fresh probe data, unlinked from the old library's title.
      // A row the other library still considers present is left alone (no row returned → dropped below).
      const rows = await db
        .insert(mediaFiles)
        .values(inserts)
        .onConflictDoUpdate({
          target: mediaFiles.path,
          set: TAKEOVER_SET,
          setWhere: sql`${mediaFiles.isMissing} = true and ${mediaFiles.libraryId} <> excluded.library_id`,
        })
        .returning({
          id: mediaFiles.id,
          path: mediaFiles.path,
          sizeBytes: mediaFiles.sizeBytes,
          mtimeMs: mediaFiles.mtimeMs,
          probeError: mediaFiles.probeError,
        });
      summary.filesAdded += rows.length;
      for (const r of rows) {
        byPath.set(r.path, {
          ...r,
          isMissing: false,
          matchStatus: 'pending',
          titleId: null,
          episodeId: null,
          parsedInfo: {},
          edition: null,
        });
        insertedIds.add(r.id);
      }
      if (rows.length < inserts.length) {
        const ok = new Set(rows.map((r) => r.path));
        for (const i of inserts) if (!ok.has(i.path)) found.delete(i.path);
      }
    }
    if (updates.length) {
      await db.transaction(async (tx) => {
        for (const u of updates) await tx.update(mediaFiles).set(u.values).where(eq(mediaFiles.id, u.id));
      });
    }
  };
  let done = 0;
  const total = toProbe.length;
  const BATCH = 50;
  for (const batch of chunks(toProbe, BATCH)) {
    abortIfNeeded();
    await mapLimit(batch, deps.probeConcurrency ?? 3, async ({ file, row }) => {
      // Stop probing as soon as an abort is requested (shutdown must not wait for a whole batch of ffprobes);
      // what was probed so far is still flushed below, then the checkpoint at the top of the loop throws.
      if (hooks.shouldAbort?.()) return;
      progress(file.path, total ? done / total : null);
      let columns: Partial<typeof mediaFiles.$inferInsert>;
      try {
        columns = probeColumns(await deps.prober.probe(file.path));
      } catch (err) {
        summary.errors++;
        columns = { probeError: (err as Error).message || 'ffprobe failed' };
        log.warn({ path: file.path, err: (err as Error).message }, 'ffprobe failed');
      }
      done++;
      if (row) {
        pendingUpdates.push({
          id: row.id,
          values: { ...columns, sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs, isMissing: false },
        });
        row.sizeBytes = file.sizeBytes;
        row.mtimeMs = file.mtimeMs;
        row.isMissing = false;
        const probeError = columns.probeError ?? null;
        if (row.probeError !== null && probeError === null) recoveredIds.add(row.id);
        row.probeError = probeError;
      } else {
        pendingInserts.push({
          libraryId: lib.id,
          path: file.path,
          sizeBytes: file.sizeBytes,
          mtimeMs: file.mtimeMs,
          matchStatus: 'pending',
          ...columns,
        });
      }
    });
    await flush();
  }
  abortIfNeeded(); // the last batch may have been cut short
  progress(null, total ? 1 : null);

  // Restored (previously missing, unchanged) files.
  const probedIds = new Set(toProbe.flatMap((p) => (p.row ? [p.row.id] : [])));
  const restoreOnly = [...restoredIds].filter((id) => !probedIds.has(id));
  for (const ids of chunks(restoreOnly)) {
    await db.update(mediaFiles).set({ isMissing: false }).where(inArray(mediaFiles.id, ids));
  }
  for (const id of restoredIds) updatedIds.add(id);
  if (opts.full) for (const id of probedIds) updatedIds.add(id);
  summary.filesUpdated = updatedIds.size;

  // Vanished → missing.
  const newlyMissing = vanished.filter((r) => !seen.has(r.id) && !r.isMissing).map((r) => r.id);
  for (const ids of chunks(newlyMissing)) {
    await db.update(mediaFiles).set({ isMissing: true }).where(inArray(mediaFiles.id, ids));
  }
  summary.filesMissing = newlyMissing.length;
  abortIfNeeded();

  // ---- 4. Group into titles ----------------------------------------------------------------------------
  const presentPaths = [...found.keys()].filter((p) => byPath.has(p)).sort();
  const plan: Map<string, PlannedFile> =
    lib.type === 'movies' ? planMovies(lib.paths, presentPaths) : planShows(lib.paths, presentPaths);
  const titleType: 'movie' | 'show' = lib.type === 'movies' ? 'movie' : 'show';

  const titleRows = await db
    .select({
      id: titles.id,
      folderPath: titles.folderPath,
      type: titles.type,
      isLocked: titles.isLocked,
      metadataStatus: titles.metadataStatus,
      tmdbId: titles.tmdbId,
      tvdbId: titles.tvdbId,
      imdbId: titles.imdbId,
    })
    .from(titles)
    .where(eq(titles.libraryId, lib.id));
  const titleById = new Map(titleRows.map((t) => [t.id, t]));
  const titleByKey = new Map(titleRows.filter((t) => t.folderPath).map((t) => [t.folderPath!, t]));

  interface Group {
    key: string;
    title: string;
    year: number | null;
    ids: { tmdbId: number | null; tvdbId: number | null; imdbId: string | null };
    files: string[];
  }
  const groups = new Map<string, Group>();
  for (const filePath of presentPaths) {
    const row = byPath.get(filePath)!;
    const p = plan.get(filePath);
    if (!p || p.kind === 'unknown' || row.matchStatus === 'ignored' || isManual(row.parsedInfo)) continue;
    const g = groups.get(p.key);
    if (g) {
      g.files.push(filePath);
      g.ids.tmdbId ??= p.ids.tmdbId;
      g.ids.tvdbId ??= p.ids.tvdbId;
      g.ids.imdbId ??= p.ids.imdbId;
    } else {
      groups.set(p.key, { key: p.key, title: p.title, year: p.year, ids: { ...p.ids }, files: [filePath] });
    }
  }

  const refreshTitleIds = new Set<string>();
  const createdTitleIds = new Set<string>();
  const usedKeys = new Set(groups.keys());
  const toCreate: Group[] = [];
  const rekeyed = new Set<string>();
  for (const g of groups.values()) {
    const current = titleByKey.get(g.key);
    if (current) {
      // Provider tags added to a folder/file fill ids the title does not have yet.
      if (!current.isLocked) {
        const patch: Partial<typeof titles.$inferInsert> = {};
        if (current.tmdbId === null && g.ids.tmdbId !== null) patch.tmdbId = g.ids.tmdbId;
        if (current.tvdbId === null && g.ids.tvdbId !== null) patch.tvdbId = g.ids.tvdbId;
        if (current.imdbId === null && g.ids.imdbId !== null) patch.imdbId = g.ids.imdbId;
        if (Object.keys(patch).length) {
          if (current.metadataStatus === 'unmatched' || current.metadataStatus === 'failed') patch.metadataStatus = 'pending';
          await db.update(titles).set(patch).where(eq(titles.id, current.id));
          if (patch.metadataStatus) refreshTitleIds.add(current.id);
        }
      }
      continue;
    }
    // Renamed/moved folder: the files are still linked to one title whose old key no longer exists → re-key
    // it instead of creating a duplicate (keeps metadata, watch history, My List).
    const linked = new Set(g.files.map((f) => byPath.get(f)?.titleId).filter((id): id is string => !!id));
    if (linked.size === 1) {
      const t = titleById.get([...linked][0]!);
      if (t && t.type === titleType && !rekeyed.has(t.id) && (!t.folderPath || !usedKeys.has(t.folderPath))) {
        rekeyed.add(t.id);
        const patch: Partial<typeof titles.$inferInsert> = { folderPath: g.key };
        if (!t.isLocked && t.metadataStatus !== 'matched' && t.metadataStatus !== 'locked') {
          Object.assign(patch, { title: g.title, sortTitle: sortTitle(g.title), year: g.year, metadataStatus: 'pending' as const });
          refreshTitleIds.add(t.id);
        }
        await db.update(titles).set(patch).where(eq(titles.id, t.id));
        if (t.folderPath) titleByKey.delete(t.folderPath);
        t.folderPath = g.key;
        titleByKey.set(g.key, t);
        continue;
      }
    }
    toCreate.push(g);
  }

  const now = new Date();
  for (const batch of chunks(toCreate)) {
    const rows = await db
      .insert(titles)
      .values(
        batch.map((g) => ({
          libraryId: lib.id,
          type: titleType,
          title: g.title,
          sortTitle: sortTitle(g.title),
          year: g.year,
          folderPath: g.key,
          tmdbId: g.ids.tmdbId,
          tvdbId: g.ids.tvdbId,
          imdbId: g.ids.imdbId,
          metadataProvider: lib.metadataProvider,
          metadataStatus: 'pending' as const,
          lastMediaAddedAt: now,
        })),
      )
      // A concurrent writer (manual create) may have inserted the same key; pick it up below.
      .onConflictDoNothing()
      .returning({
        id: titles.id,
        folderPath: titles.folderPath,
        type: titles.type,
        isLocked: titles.isLocked,
        metadataStatus: titles.metadataStatus,
        tmdbId: titles.tmdbId,
        tvdbId: titles.tvdbId,
        imdbId: titles.imdbId,
      });
    for (const r of rows) {
      titleByKey.set(r.folderPath!, r);
      titleById.set(r.id, r);
      createdTitleIds.add(r.id);
    }
    const missingKeys = batch.map((g) => g.key).filter((k) => !titleByKey.has(k));
    if (missingKeys.length) {
      const again = await db
        .select({
          id: titles.id,
          folderPath: titles.folderPath,
          type: titles.type,
          isLocked: titles.isLocked,
          metadataStatus: titles.metadataStatus,
          tmdbId: titles.tmdbId,
          tvdbId: titles.tvdbId,
          imdbId: titles.imdbId,
        })
        .from(titles)
        .where(and(eq(titles.libraryId, lib.id), inArray(titles.folderPath, missingKeys)));
      for (const r of again) titleByKey.set(r.folderPath!, r);
    }
  }
  summary.titlesAdded = createdTitleIds.size;
  abortIfNeeded();

  // ---- 5. Seasons / episodes (shows) ---------------------------------------------------------------------
  const episodeIdByKey = new Map<string, string>();
  const showsWithNewEpisodes = new Set<string>();
  if (lib.type === 'shows') {
    const needSeasons = new Map<string, { titleId: string; seasonNumber: number }>();
    const needEpisodes = new Map<string, { titleId: string; seasonNumber: number; episodeNumber: number; airDate: string | null }>();
    for (const g of groups.values()) {
      const t = titleByKey.get(g.key);
      if (!t) continue;
      for (const f of g.files) {
        const p = plan.get(f);
        if (p?.kind !== 'episode') continue;
        needSeasons.set(`${t.id}:${p.seasonNumber}`, { titleId: t.id, seasonNumber: p.seasonNumber });
        for (const e of p.episodeNumbers) {
          needEpisodes.set(`${t.id}:${p.seasonNumber}:${e}`, {
            titleId: t.id,
            seasonNumber: p.seasonNumber,
            episodeNumber: e,
            airDate: p.airDate,
          });
        }
      }
    }
    const showIds = [...new Set([...needSeasons.values()].map((s) => s.titleId))];
    for (const batch of chunks([...needSeasons.values()])) {
      await db
        .insert(seasons)
        .values(batch.map((s) => ({ ...s, name: s.seasonNumber === 0 ? 'Specials' : `Season ${s.seasonNumber}` })))
        .onConflictDoNothing();
    }
    const seasonId = new Map<string, string>();
    for (const ids of chunks(showIds)) {
      const rows = await db
        .select({ id: seasons.id, titleId: seasons.titleId, seasonNumber: seasons.seasonNumber })
        .from(seasons)
        .where(inArray(seasons.titleId, ids));
      for (const r of rows) seasonId.set(`${r.titleId}:${r.seasonNumber}`, r.id);
    }
    for (const batch of chunks([...needEpisodes.values()])) {
      const inserted = await db
        .insert(episodes)
        .values(
          batch.map((e) => ({
            titleId: e.titleId,
            seasonId: seasonId.get(`${e.titleId}:${e.seasonNumber}`)!,
            seasonNumber: e.seasonNumber,
            episodeNumber: e.episodeNumber,
            name: `Episode ${e.episodeNumber}`,
            airDate: e.airDate,
          })),
        )
        .onConflictDoNothing()
        .returning({ titleId: episodes.titleId });
      for (const r of inserted) showsWithNewEpisodes.add(r.titleId);
    }
    for (const ids of chunks(showIds)) {
      const rows = await db
        .select({ id: episodes.id, titleId: episodes.titleId, s: episodes.seasonNumber, e: episodes.episodeNumber })
        .from(episodes)
        .where(inArray(episodes.titleId, ids));
      for (const r of rows) episodeIdByKey.set(`${r.titleId}:${r.s}:${r.e}`, r.id);
    }
  }

  // ---- 6. Link files ----------------------------------------------------------------------------------
  interface LinkUpdate {
    id: string;
    titleId: string | null;
    episodeId: string | null;
    matchStatus: 'matched' | 'unmatched' | 'ignored' | 'pending';
    parsedInfo: ParsedMediaInfo;
    edition: string | null;
  }
  const linkUpdates: LinkUpdate[] = [];
  const titlesWithNewFiles = new Set<string>();
  /** Titles that gained a file viewers can play (new or recovered, probed without error): "recently added". */
  const titlesWithNewPlayableFiles = new Set<string>();
  for (const filePath of presentPaths) {
    const row = byPath.get(filePath)!;
    const p = plan.get(filePath)!;
    const parsed = toParsedInfo(p);
    let next: LinkUpdate;
    if (row.matchStatus === 'ignored' || isManual(row.parsedInfo)) {
      // Admin decisions stick; only refresh what the name says.
      next = {
        id: row.id,
        titleId: row.titleId,
        episodeId: row.episodeId,
        matchStatus: row.matchStatus,
        parsedInfo: { ...parsed, ...(isManual(row.parsedInfo) ? { manual: true } : {}) },
        edition: p.kind === 'movie' ? p.edition : row.edition,
      };
    } else if (p.kind === 'unknown') {
      next = { id: row.id, titleId: null, episodeId: null, matchStatus: 'unmatched', parsedInfo: parsed, edition: null };
    } else {
      const t = titleByKey.get(p.key);
      const episodeId =
        p.kind === 'episode' && t ? (episodeIdByKey.get(`${t.id}:${p.seasonNumber}:${p.episodeNumbers[0]}`) ?? null) : null;
      if (!t || (p.kind === 'episode' && !episodeId)) {
        next = { id: row.id, titleId: null, episodeId: null, matchStatus: 'unmatched', parsedInfo: parsed, edition: null };
      } else {
        next = {
          id: row.id,
          titleId: t.id,
          episodeId,
          matchStatus: 'matched',
          parsedInfo: parsed,
          edition: p.kind === 'movie' ? p.edition : null,
        };
        if (insertedIds.has(row.id)) titlesWithNewFiles.add(t.id);
      }
    }
    if (
      next.titleId &&
      next.matchStatus === 'matched' &&
      row.probeError === null &&
      (insertedIds.has(row.id) || recoveredIds.has(row.id))
    ) {
      titlesWithNewPlayableFiles.add(next.titleId);
    }
    const changed =
      next.titleId !== row.titleId ||
      next.episodeId !== row.episodeId ||
      next.matchStatus !== row.matchStatus ||
      next.edition !== row.edition ||
      stableJson(next.parsedInfo) !== stableJson(row.parsedInfo);
    if (changed) linkUpdates.push(next);
  }
  for (const batch of chunks(linkUpdates)) {
    // One UPDATE … FROM (VALUES …) per batch instead of a statement per file.
    const values = sql.join(
      batch.map(
        (u) =>
          sql`(${u.id}::uuid, ${u.titleId}::uuid, ${u.episodeId}::uuid, ${u.matchStatus}::text, ${JSON.stringify(u.parsedInfo)}::jsonb, ${u.edition}::text)`,
      ),
      sql`, `,
    );
    await db.execute(sql`
      update ${mediaFiles} as m set
        title_id = v.title_id, episode_id = v.episode_id, match_status = v.match_status,
        parsed_info = v.parsed_info, edition = v.edition, updated_at = now()
      from (values ${values}) as v(id, title_id, episode_id, match_status, parsed_info, edition)
      where m.id = v.id`);
  }
  abortIfNeeded();

  // ---- 7. Sidecar subtitles ----------------------------------------------------------------------------
  await syncSidecarSubtitles(db, lib.id, reachable, videosByDir, subtitlesByDir, byPath);

  // ---- 8. Visibility + "recently added" ------------------------------------------------------------------
  // `isHidden` tracks presence only. A title whose present files all failed to probe stays unhidden (admins see
  // and fix it) but the catalog leaves it out until a re-probe succeeds (services/visibility mediaFilePlayable).
  await db
    .update(titles)
    .set({ isHidden: true })
    .where(and(eq(titles.libraryId, lib.id), eq(titles.isHidden, false), not(titleHasPresentFile())));
  const unhide = hiddenEmpty.map((r) => r.id);
  for (const ids of chunks(unhide)) {
    await db.update(titles).set({ isHidden: false }).where(and(inArray(titles.id, ids), titleHasPresentFile()));
  }
  const touched = [...titlesWithNewPlayableFiles].filter((id) => !createdTitleIds.has(id));
  for (const ids of chunks(touched)) {
    await db.update(titles).set({ lastMediaAddedAt: now }).where(inArray(titles.id, ids));
  }

  // ---- 9. Metadata jobs -----------------------------------------------------------------------------------
  // New titles; existing shows that gained episodes/files; re-keyed or newly tagged unmatched titles.
  for (const id of createdTitleIds) refreshTitleIds.add(id);
  if (lib.type === 'shows') {
    for (const id of showsWithNewEpisodes) refreshTitleIds.add(id);
    for (const id of titlesWithNewFiles) refreshTitleIds.add(id);
  }
  for (const titleId of refreshTitleIds) {
    try {
      await deps.jobs.enqueue(METADATA_REFRESH_JOB, { titleId }, { singletonKey: titleId });
    } catch (err) {
      log.warn({ err, titleId }, 'could not queue metadata refresh');
    }
  }

  await db.update(libraries).set({ lastScanCompletedAt: new Date() }).where(eq(libraries.id, lib.id));
  summary.durationMs = Date.now() - started;
  log.info({ summary, library: lib.name }, 'library scan finished');
  return summary;
}

/**
 * Reconciles `external_subtitles` for the present files of a library with the sidecars found on disk.
 * Rows under unreachable paths are left alone.
 */
async function syncSidecarSubtitles(
  db: Db,
  libraryId: string,
  reachable: string[],
  videosByDir: Map<string, string[]>,
  subtitlesByDir: Map<string, string[]>,
  byPath: Map<string, MediaRow>,
): Promise<void> {
  const subsIndex = indexSubsFolders(subtitlesByDir);
  const desired = new Map<
    string,
    { mediaFileId: string; path: string; format: string; language: string | null; isForced: boolean; isHearingImpaired: boolean }
  >();
  for (const [dir, names] of videosByDir) {
    const present = names.filter((n) => byPath.has(path.join(dir, n)));
    for (const m of matchSidecarSubtitles(dir, present, subtitlesByDir, subsIndex)) {
      const row = byPath.get(path.join(dir, m.videoName));
      if (!row || desired.has(m.path)) continue;
      desired.set(m.path, {
        mediaFileId: row.id,
        path: m.path,
        format: m.format,
        language: m.tags.language,
        isForced: m.tags.isForced,
        isHearingImpaired: m.tags.isHearingImpaired,
      });
    }
  }

  const current = await db
    .select({
      id: externalSubtitles.id,
      path: externalSubtitles.path,
      mediaFileId: externalSubtitles.mediaFileId,
      format: externalSubtitles.format,
      language: externalSubtitles.language,
      isForced: externalSubtitles.isForced,
      isHearingImpaired: externalSubtitles.isHearingImpaired,
    })
    .from(externalSubtitles)
    .innerJoin(mediaFiles, eq(mediaFiles.id, externalSubtitles.mediaFileId))
    .where(eq(mediaFiles.libraryId, libraryId));

  const stale = current
    .filter((c) => !desired.has(c.path) && reachable.some((r) => isInside(c.path, r)))
    .map((c) => c.id);
  for (const ids of chunks(stale)) await db.delete(externalSubtitles).where(inArray(externalSubtitles.id, ids));

  const byExistingPath = new Map(current.map((c) => [c.path, c]));
  const upserts = [...desired.values()].filter((d) => {
    const c = byExistingPath.get(d.path);
    return (
      !c ||
      c.mediaFileId !== d.mediaFileId ||
      c.format !== d.format ||
      c.language !== d.language ||
      c.isForced !== d.isForced ||
      c.isHearingImpaired !== d.isHearingImpaired
    );
  });
  for (const batch of chunks(upserts)) {
    await db
      .insert(externalSubtitles)
      .values(batch)
      .onConflictDoUpdate({
        target: externalSubtitles.path,
        set: {
          mediaFileId: sql`excluded.media_file_id`,
          format: sql`excluded.format`,
          language: sql`excluded.language`,
          isForced: sql`excluded.is_forced`,
          isHearingImpaired: sql`excluded.is_hearing_impaired`,
        },
      });
  }
}
