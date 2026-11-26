import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Library } from '@viaucloudy/contracts';
import type { App } from '../../src/app';
import { collections, episodes, mediaFiles, titles } from '../../src/db/schema';
import type { ScanSummary } from '../../src/services/types';
import type { ApiClient } from './api';
import { renderCollectionArt, type DemoArtworkStore } from './artwork';
import type { DemoCatalog, DemoShow } from './catalog/types';
import { libraryDirs } from './media/paths';

/** True when `dir` is inside one of the server's MEDIA_ROOTS (libraries may only point there). */
export async function insideMediaRoots(dir: string, roots: string[]): Promise<boolean> {
  const real = await realpath(dir);
  for (const root of roots) {
    let r: string;
    try {
      r = await realpath(root);
    } catch {
      continue;
    }
    const rel = path.relative(r, real);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true;
  }
  return false;
}

export interface DemoLibraries {
  movies: Library;
  shows: Library;
  scans: ScanSummary[];
}

/**
 * The Movies and Shows libraries over the demo media (created through the admin API when missing), then a real
 * scan of each: walk, ffprobe, titles / seasons / episodes, sidecar subtitles.
 */
export async function ensureLibraries(app: App, admin: ApiClient, mediaDir: string): Promise<DemoLibraries> {
  const dirs = libraryDirs(mediaDir);
  const existing = await admin.library.list();
  const find = (dir: string) => existing.find((l) => l.paths.some((p) => path.resolve(p) === path.resolve(dir)));
  const movies =
    find(dirs.movies) ??
    (await admin.library.create({ name: 'Movies', type: 'movies', paths: [dirs.movies], metadataProvider: 'tmdb', watchForChanges: false }));
  const shows =
    find(dirs.shows) ??
    (await admin.library.create({ name: 'Shows', type: 'shows', paths: [dirs.shows], metadataProvider: 'tvdb', watchForChanges: false }));
  const scans = [await app.services.library.scanLibrary(movies.id), await app.services.library.scanLibrary(shows.id)];
  return { movies, shows, scans };
}

/** Skip-intro / skip-credits markers via the admin API (validated against each file's probed duration). */
export async function ensureEpisodeMarkers(app: App, admin: ApiClient, shows: DemoShow[], titleIds: Map<string, string>): Promise<number> {
  let updated = 0;
  for (const show of shows) {
    const titleId = titleIds.get(show.slug);
    if (!titleId) continue;
    const rows = await app.db
      .select({ id: episodes.id, durationMs: mediaFiles.durationMs })
      .from(episodes)
      .innerJoin(mediaFiles, and(eq(mediaFiles.episodeId, episodes.id), eq(mediaFiles.isMissing, false)))
      .where(and(eq(episodes.titleId, titleId), isNull(episodes.introStartMs), isNotNull(mediaFiles.durationMs)));
    for (const row of rows) {
      const m = show.markers;
      const creditsStartMs = row.durationMs! - m.creditsBeforeEndSec * 1000;
      if (creditsStartMs <= m.introEndSec * 1000) continue; // clip too short for markers
      await admin.admin.updateEpisode(row.id, { introStartMs: m.introStartSec * 1000, introEndMs: m.introEndSec * 1000, creditsStartMs });
      updated++;
    }
  }
  return updated;
}

/** Curated home-page collections (admin API) with generated artwork. */
export async function ensureCollections(
  app: App,
  admin: ApiClient,
  catalog: DemoCatalog,
  titleIds: Map<string, string>,
  art: DemoArtworkStore,
): Promise<number> {
  const existing = await admin.admin.listCollections({ kind: 'manual' });
  let created = 0;
  for (const [i, c] of catalog.collections.entries()) {
    const images = await renderCollectionArt(art, c);
    let id = existing.find((e) => e.name === c.name)?.id;
    if (!id) {
      const ids = c.titles.map((slug) => titleIds.get(slug)).filter((x): x is string => !!x);
      id = (await admin.admin.createCollection({ name: c.name, description: c.description, showOnHome: true, sortOrder: i + 1, titleIds: ids })).id;
      created++;
    }
    // The admin API has no artwork fields for manual collections: set the generated images directly.
    await app.db
      .update(collections)
      .set({ posterKey: images.poster, backdropKey: images.backdrop })
      .where(and(eq(collections.id, id), isNull(collections.posterKey)));
  }
  return created;
}

/** Titles in the demo libraries (summary). */
export async function countTitles(app: App, libs: { movies: string; shows: string }): Promise<{ movies: number; shows: number; episodes: number }> {
  const n = (rows: unknown[]) => rows.length;
  const [movies, shows, eps] = await Promise.all([
    app.db.select({ id: titles.id }).from(titles).where(eq(titles.libraryId, libs.movies)).then(n),
    app.db.select({ id: titles.id }).from(titles).where(eq(titles.libraryId, libs.shows)).then(n),
    app.db.select({ id: episodes.id }).from(episodes).innerJoin(titles, eq(titles.id, episodes.titleId)).where(eq(titles.libraryId, libs.shows)).then(n),
  ]);
  return { movies, shows, episodes: eps };
}
