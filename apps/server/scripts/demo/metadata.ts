import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { maturityFromRating } from '@viaucloudy/contracts';
import type { Db, DbOrTx } from '../../src/db/client';
import { episodes, genres, people, seasons, titleCredits, titleGenres, titles } from '../../src/db/schema';
import { slugify, sortTitleOf } from '../../src/modules/metadata/model';
import { renderPersonArt, renderTitleArt, type DemoArtworkStore, type TitleArt } from './artwork';
import type { DemoCatalog, DemoMovie, DemoPerson, DemoShow } from './catalog/types';
import { movieFolder, showFolder } from './media/paths';
import { daysBefore, isoDay } from './util';

/**
 * Applies the fictional catalog metadata to the titles the real scanner created — the job TMDB/TVDB would do —
 * with the same tables the metadata module writes. Titles end up `matched` + `isLocked` without provider ids,
 * which the metadata service never searches for, so nothing ever calls TMDB/TVDB for demo content.
 *
 * Re-runs are conservative: a title that already carries demo metadata is left alone (admin edits survive);
 * its artwork files are still re-created when missing from the image cache.
 */

export interface MetadataReport {
  applied: number;
  skipped: number;
  /** Catalog slug → title id. */
  titleIds: Map<string, string>;
  missing: string[];
}

type TitleRow = Pick<typeof titles.$inferSelect, 'id' | 'folderPath' | 'metadataStatus' | 'isLocked' | 'posterKey'>;

const isSeeded = (row: TitleRow) => row.metadataStatus === 'matched' && row.isLocked && !!row.posterKey?.startsWith('demo_');

/** Fictional people have no provider ids: identify them by name among provider-less rows. */
async function ensurePeople(db: Db, list: DemoPerson[], art: DemoArtworkStore): Promise<Map<string, string>> {
  const keys = await Promise.all(list.map((p) => renderPersonArt(art, p)));
  const existing = await db
    .select({ id: people.id, name: people.name, profileKey: people.profileKey })
    .from(people)
    .where(and(inArray(people.name, list.map((p) => p.name)), isNull(people.tmdbId), isNull(people.tvdbId)));
  const byName = new Map(existing.map((r) => [r.name, r]));
  const ids = new Map<string, string>();
  for (const [i, person] of list.entries()) {
    const found = byName.get(person.name);
    if (found) {
      if (!found.profileKey) await db.update(people).set({ profileKey: keys[i]! }).where(eq(people.id, found.id));
      ids.set(person.key, found.id);
      continue;
    }
    const [row] = await db.insert(people).values({ name: person.name, profileKey: keys[i]! }).returning({ id: people.id });
    ids.set(person.key, row!.id);
  }
  return ids;
}

async function applyGenres(tx: DbOrTx, titleId: string, names: string[]): Promise<void> {
  await tx.delete(titleGenres).where(eq(titleGenres.titleId, titleId));
  const list = names.map((name) => ({ name, slug: slugify(name) }));
  if (list.length === 0) return;
  // Sorted by slug like the metadata module, so concurrent upserts lock genre rows in the same order.
  const rows = await tx
    .insert(genres)
    .values([...list].sort((a, b) => a.slug.localeCompare(b.slug)))
    .onConflictDoUpdate({ target: genres.slug, set: { slug: sql`excluded.slug` } })
    .returning({ id: genres.id, slug: genres.slug });
  const ids = new Map(rows.map((r) => [r.slug, r.id]));
  await tx.insert(titleGenres).values(list.map((g, i) => ({ titleId, genreId: ids.get(g.slug)!, sortOrder: i })));
}

async function applyCredits(tx: DbOrTx, titleId: string, item: DemoMovie | DemoShow, personIds: Map<string, string>): Promise<void> {
  await tx.delete(titleCredits).where(eq(titleCredits.titleId, titleId));
  const rows = item.credits.map((c, i) => {
    const personId = personIds.get(c.person);
    if (!personId) throw new Error(`Unknown demo person "${c.person}" in ${item.slug}`);
    return { titleId, personId, role: c.role, character: c.character ?? null, sortOrder: i };
  });
  if (rows.length) await tx.insert(titleCredits).values(rows);
}

/** Seasons, named episodes (the scanner created "Episode N" rows for the files) and the announced episode. */
async function applySeasons(tx: DbOrTx, titleId: string, show: DemoShow, art: TitleArt, now: Date): Promise<void> {
  if (show.seasons.length === 0) return;
  const seasonRows = await tx
    .insert(seasons)
    .values(
      show.seasons.map((s) => ({
        titleId,
        seasonNumber: s.number,
        name: `Season ${s.number}`,
        overview: s.overview,
        airDate: s.airDate,
        posterKey: art.seasonPosters.get(s.number) ?? null,
      })),
    )
    .onConflictDoUpdate({
      target: [seasons.titleId, seasons.seasonNumber],
      set: { name: sql`excluded.name`, overview: sql`excluded.overview`, airDate: sql`excluded.air_date`, posterKey: sql`excluded.poster_key`, updatedAt: now },
    })
    .returning({ id: seasons.id, n: seasons.seasonNumber });
  const seasonId = new Map(seasonRows.map((r) => [r.n, r.id]));

  const rows: Array<typeof episodes.$inferInsert> = show.seasons.flatMap((s) =>
    s.episodes.map((ep, i) => ({
      titleId,
      seasonId: seasonId.get(s.number)!,
      seasonNumber: s.number,
      episodeNumber: i + 1,
      name: ep.name,
      overview: ep.overview,
      airDate: isoDay(new Date(Date.parse(`${s.airDate}T00:00:00Z`) + i * 7 * 86_400_000)),
      runtimeMinutes: ep.runtimeMinutes,
      stillKey: art.stills.get(`${s.number}x${i + 1}`) ?? null,
    })),
  );
  if (show.upcoming) {
    const u = show.upcoming;
    const sid = seasonId.get(u.season);
    if (!sid) throw new Error(`Upcoming episode of ${show.slug} needs season ${u.season} in the catalog`);
    rows.push({
      titleId,
      seasonId: sid,
      seasonNumber: u.season,
      episodeNumber: u.episode,
      name: u.name,
      overview: u.overview,
      airDate: isoDay(new Date(now.getTime() + u.inDays * 86_400_000)),
      runtimeMinutes: show.seasons.find((s) => s.number === u.season)?.episodes[0]?.runtimeMinutes ?? null,
      stillKey: art.stills.get(`${u.season}x${u.episode}`) ?? null,
    });
  }
  await tx
    .insert(episodes)
    .values(rows)
    .onConflictDoUpdate({
      target: [episodes.titleId, episodes.seasonNumber, episodes.episodeNumber],
      set: {
        seasonId: sql`excluded.season_id`,
        name: sql`excluded.name`,
        overview: sql`excluded.overview`,
        airDate: sql`excluded.air_date`,
        runtimeMinutes: sql`excluded.runtime_minutes`,
        stillKey: sql`excluded.still_key`,
        updatedAt: now,
      },
    });
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

async function applyTitle(db: Db, row: TitleRow, item: DemoMovie | DemoShow, art: TitleArt, personIds: Map<string, string>, now: Date): Promise<void> {
  const isShow = 'seasons' in item;
  const addedAt = daysBefore(now, item.addedDaysAgo);
  const lastMediaAddedAt = isShow && item.newEpisodesDaysAgo !== undefined ? daysBefore(now, item.newEpisodesDaysAgo) : addedAt;
  await db.transaction(async (tx) => {
    await tx
      .update(titles)
      .set({
        title: item.title,
        originalTitle: item.originalTitle ?? null,
        sortTitle: sortTitleOf(item.title),
        overview: item.overview,
        tagline: item.tagline,
        year: item.year,
        releaseDate: item.releaseDate,
        endDate: isShow ? (item.endDate ?? null) : null,
        status: isShow ? item.status : 'Released',
        runtimeMinutes: isShow ? median(item.seasons.flatMap((s) => s.episodes.map((e) => e.runtimeMinutes))) : item.runtimeMinutes,
        contentRating: item.contentRating,
        maturityLevel: maturityFromRating(item.contentRating),
        originalLanguage: item.originalLanguage,
        countries: item.countries,
        studios: item.studios,
        popularity: item.popularity,
        voteAverage: item.voteAverage,
        voteCount: item.voteCount,
        posterKey: art.poster,
        backdropKey: art.backdrop,
        thumbKey: art.thumb,
        logoKey: art.logo,
        tmdbId: null,
        tvdbId: null,
        imdbId: null,
        metadataStatus: 'matched',
        metadataUpdatedAt: now,
        isLocked: true,
        addedAt,
        lastMediaAddedAt,
      })
      .where(eq(titles.id, row.id));
    await applyGenres(tx, row.id, item.genres);
    await applyCredits(tx, row.id, item, personIds);
    if (isShow) await applySeasons(tx, row.id, item, art, now);
  });
}

export async function applyDemoMetadata(
  db: Db,
  opts: {
    catalog: DemoCatalog;
    mediaDir: string;
    libraryIds: string[];
    art: DemoArtworkStore;
    now: Date;
    log?: (msg: string) => void;
  },
): Promise<MetadataReport> {
  const log = opts.log ?? (() => undefined);
  const rows = await db
    .select({ id: titles.id, folderPath: titles.folderPath, metadataStatus: titles.metadataStatus, isLocked: titles.isLocked, posterKey: titles.posterKey })
    .from(titles)
    .where(inArray(titles.libraryId, opts.libraryIds));
  const byFolder = new Map(rows.map((r) => [r.folderPath, r]));
  const personIds = await ensurePeople(db, opts.catalog.people, opts.art);

  const report: MetadataReport = { applied: 0, skipped: 0, titleIds: new Map(), missing: [] };
  const items: Array<{ item: DemoMovie | DemoShow; folder: string }> = [
    ...opts.catalog.movies.map((m) => ({ item: m as DemoMovie | DemoShow, folder: movieFolder(opts.mediaDir, m) })),
    ...opts.catalog.shows.map((s) => ({ item: s as DemoMovie | DemoShow, folder: showFolder(opts.mediaDir, s) })),
  ];
  for (const { item, folder } of items) {
    const row = byFolder.get(folder);
    if (!row) {
      report.missing.push(item.slug);
      log(`  ! ${item.title}: no title was scanned at ${folder}`);
      continue;
    }
    report.titleIds.set(item.slug, row.id);
    const art = await renderTitleArt(opts.art, item);
    if (isSeeded(row)) {
      report.skipped++;
      continue;
    }
    await applyTitle(db, row, item, art, personIds, opts.now);
    report.applied++;
  }
  return report;
}
