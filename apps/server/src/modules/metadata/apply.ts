import { and, count, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { maturityFromRating, UNRATED_MATURITY } from '@viaucloudy/contracts';
import type { Db, DbOrTx } from '../../db/client';
import {
  collectionItems,
  collections,
  episodes,
  genres,
  mediaFiles,
  people,
  playbackSessions,
  seasons,
  titleCredits,
  titleGenres,
  titles,
  watchHistory,
  watchProgress,
} from '../../db/schema';
import { remoteImageId } from './images';
import {
  pickContentRating,
  slugify,
  sortTitleOf,
  unique,
  yearOf,
  type FetchContext,
  type NormalizedCredit,
  type NormalizedEpisode,
  type NormalizedTitle,
  type RemoteImage,
} from './model';

type TitleRow = typeof titles.$inferSelect;

/**
 * How incoming provider data is combined with what is stored:
 *  - replace: a new identity (first match / manual re-match) — provider values win, even when empty
 *  - update:  routine refresh of the same identity — provider values win, gaps keep the stored value
 *  - fill:    locked title without `force` — stored values win, only empty fields are filled
 */
export type ApplyMode = 'replace' | 'update' | 'fill';

/** Downloaded artwork: `source:id` → image key. Images that failed to download are absent. */
export type ImageKeys = Map<string, string>;

const keyOf = (keys: ImageKeys, img: RemoteImage | null | undefined): string | null => (img ? (keys.get(remoteImageId(img)) ?? null) : null);

function merge<T>(mode: ApplyMode, stored: T | null, incoming: T | null): T | null {
  if (mode === 'fill') return stored ?? incoming;
  if (mode === 'replace') return incoming;
  return incoming ?? stored;
}

/**
 * Row-lock ordering. Genres and people are shared between titles, and INSERT … ON CONFLICT DO UPDATE locks the
 * conflicting rows in VALUES order: two concurrent refreshes upserting overlapping sets in different orders
 * (provider order) would deadlock. Every transaction therefore upserts shared rows sorted by their conflict key.
 */
const byKey =
  <T>(key: (item: T) => string | number) =>
  (a: T, b: T): number => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };

function mergeList(mode: ApplyMode, stored: string[], incoming: string[]): string[] {
  if (mode === 'fill') return stored.length ? stored : incoming;
  if (mode === 'replace') return incoming;
  return incoming.length ? incoming : stored;
}

/** Placeholder names for seasons/episodes the provider left unnamed. */
export const seasonName = (n: number): string => (n === 0 ? 'Specials' : `Season ${n}`);
export const episodeName = (n: number): string => `Episode ${n}`;

/** The column values for `titles` after merging. */
export function titleUpdate(row: TitleRow, data: NormalizedTitle, mode: ApplyMode, ctx: FetchContext, keys: ImageKeys) {
  const title = mode === 'fill' ? row.title : (data.title ?? row.title);
  const releaseDate = merge(mode, row.releaseDate, data.releaseDate);
  // The scanner's filename year survives when the provider has no release date.
  const year = mode === 'fill' ? (row.year ?? yearOf(data.releaseDate)) : (yearOf(data.releaseDate) ?? row.year);

  // Certification for the library country → maturity. A locked title keeps an admin-chosen rating/maturity;
  // only a title that was never rated gets one.
  const incomingRating = pickContentRating(data.contentRatings, ctx.country);
  let contentRating = row.contentRating;
  let maturityLevel = row.maturityLevel;
  if (mode !== 'fill' || (row.contentRating === null && row.maturityLevel === UNRATED_MATURITY)) {
    contentRating = mode === 'update' ? (incomingRating ?? row.contentRating) : incomingRating;
    maturityLevel = maturityFromRating(contentRating);
  }

  return {
    title,
    sortTitle: title === row.title && mode === 'fill' ? row.sortTitle : sortTitleOf(title),
    originalTitle: merge(mode, row.originalTitle, data.originalTitle),
    overview: merge(mode, row.overview, data.overview),
    tagline: merge(mode, row.tagline, data.tagline),
    year,
    releaseDate,
    endDate: merge(mode, row.endDate, data.endDate),
    status: merge(mode, row.status, data.status),
    runtimeMinutes: merge(mode, row.runtimeMinutes, data.runtimeMinutes),
    originalLanguage: merge(mode, row.originalLanguage, data.originalLanguage),
    countries: mergeList(mode, row.countries, data.countries),
    studios: mergeList(mode, row.studios, data.studios),
    contentRating,
    maturityLevel,
    popularity: merge(mode, row.popularity || null, data.popularity) ?? 0,
    voteAverage: merge(mode, row.voteAverage, data.voteAverage),
    voteCount: merge(mode, row.voteCount, data.voteCount),
    tmdbId: merge(mode, row.tmdbId, data.tmdbId),
    tvdbId: merge(mode, row.tvdbId, data.tvdbId),
    imdbId: merge(mode, row.imdbId, data.imdbId),
    trailerYoutubeKey: merge(mode, row.trailerYoutubeKey, data.trailerYoutubeKey),
    // Artwork of a previous (wrong) identity is dropped on replace; a routine refresh whose download failed
    // keeps the art it had.
    posterKey: merge(mode, row.posterKey, keyOf(keys, data.images.poster)),
    backdropKey: merge(mode, row.backdropKey, keyOf(keys, data.images.backdrop)),
    thumbKey: merge(mode, row.thumbKey, keyOf(keys, data.images.thumb)),
    logoKey: merge(mode, row.logoKey, keyOf(keys, data.images.logo)),
    metadataProvider: data.provider,
    metadataStatus: 'matched' as const,
    metadataUpdatedAt: new Date(),
  };
}

async function applyGenres(tx: DbOrTx, titleId: string, data: NormalizedTitle): Promise<void> {
  const list = unique(data.genres, (g) => g.slug).filter((g) => g.slug);
  await tx.delete(titleGenres).where(eq(titleGenres.titleId, titleId));
  if (!list.length) return;
  const rows = await tx
    .insert(genres)
    .values([...list].sort(byKey((g) => g.slug)).map((g) => ({ name: g.name, slug: g.slug, tmdbId: g.tmdbId })))
    .onConflictDoUpdate({ target: genres.slug, set: { tmdbId: sql`coalesce(${genres.tmdbId}, excluded.tmdb_id)` } })
    .returning({ id: genres.id, slug: genres.slug });
  const ids = new Map(rows.map((r) => [r.slug, r.id]));
  await tx
    .insert(titleGenres)
    .values(list.map((g, i) => ({ titleId, genreId: ids.get(g.slug)!, sortOrder: i })))
    .onConflictDoNothing();
}

/** Upsert people by provider id; returns `tmdb:<id>` / `tvdb:<id>` → person id. */
async function upsertPeople(tx: DbOrTx, credits: NormalizedCredit[], keys: ImageKeys): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // Sorted by conflict key (see byKey): people are shared by many titles.
  const byTmdb = unique(credits.filter((c) => c.tmdbId !== null), (c) => c.tmdbId).sort(byKey((c) => c.tmdbId!));
  const byTvdb = unique(credits.filter((c) => c.tmdbId === null && c.tvdbId !== null), (c) => c.tvdbId).sort(byKey((c) => c.tvdbId!));
  if (byTmdb.length) {
    const rows = await tx
      .insert(people)
      .values(byTmdb.map((c) => ({ name: c.name, tmdbId: c.tmdbId, profileKey: keyOf(keys, c.image) })))
      .onConflictDoUpdate({
        target: people.tmdbId,
        set: { name: sql`excluded.name`, profileKey: sql`coalesce(excluded.profile_key, ${people.profileKey})` },
      })
      .returning({ id: people.id, tmdbId: people.tmdbId });
    for (const r of rows) out.set(`tmdb:${r.tmdbId}`, r.id);
  }
  if (byTvdb.length) {
    const rows = await tx
      .insert(people)
      .values(byTvdb.map((c) => ({ name: c.name, tvdbId: c.tvdbId, profileKey: keyOf(keys, c.image) })))
      .onConflictDoUpdate({
        target: people.tvdbId,
        set: { name: sql`excluded.name`, profileKey: sql`coalesce(excluded.profile_key, ${people.profileKey})` },
      })
      .returning({ id: people.id, tvdbId: people.tvdbId });
    for (const r of rows) out.set(`tvdb:${r.tvdbId}`, r.id);
  }
  return out;
}

async function applyCredits(tx: DbOrTx, titleId: string, data: NormalizedTitle, keys: ImageKeys): Promise<void> {
  const personIds = await upsertPeople(tx, data.credits, keys);
  await tx.delete(titleCredits).where(eq(titleCredits.titleId, titleId));
  const rows = data.credits
    .map((c, i) => ({
      titleId,
      personId: personIds.get(c.tmdbId !== null ? `tmdb:${c.tmdbId}` : `tvdb:${c.tvdbId}`),
      role: c.role,
      character: c.character,
      sortOrder: i,
    }))
    .filter((r): r is typeof r & { personId: string } => !!r.personId);
  if (rows.length) await tx.insert(titleCredits).values(rows);
}

/** TMDB collection membership (movies). Manual collections are never touched. */
async function applyCollection(tx: DbOrTx, titleId: string, data: NormalizedTitle, mode: ApplyMode, keys: ImageKeys): Promise<void> {
  const c = data.collection;
  let keepId: string | null = null;
  if (c) {
    const [row] = await tx
      .insert(collections)
      .values({
        name: c.name,
        slug: `tmdb-${c.tmdbId}-${slugify(c.name)}`.slice(0, 120),
        description: c.overview,
        kind: 'tmdb',
        tmdbCollectionId: c.tmdbId,
        posterKey: keyOf(keys, c.poster),
        backdropKey: keyOf(keys, c.backdrop),
      })
      .onConflictDoUpdate({
        target: collections.tmdbCollectionId,
        set: {
          name: sql`excluded.name`,
          description: sql`coalesce(excluded.description, ${collections.description})`,
          posterKey: sql`coalesce(excluded.poster_key, ${collections.posterKey})`,
          backdropKey: sql`coalesce(excluded.backdrop_key, ${collections.backdropKey})`,
          updatedAt: new Date(),
        },
      })
      .returning({ id: collections.id });
    keepId = row!.id;
    await tx
      .insert(collectionItems)
      .values({ collectionId: keepId, titleId, sortOrder: c.sortOrder })
      .onConflictDoUpdate({ target: [collectionItems.collectionId, collectionItems.titleId], set: { sortOrder: c.sortOrder } });
  }
  if (mode === 'fill') return;
  // Drop memberships of other provider collections (e.g. after a re-match).
  const others = tx
    .select({ id: collections.id })
    .from(collections)
    .where(keepId ? and(eq(collections.kind, 'tmdb'), ne(collections.id, keepId)) : eq(collections.kind, 'tmdb'));
  await tx.delete(collectionItems).where(and(eq(collectionItems.titleId, titleId), inArray(collectionItems.collectionId, others)));
}

const EPISODE_CHUNK = 500;

/**
 * Upsert seasons by (title, number) and episodes by (title, season, episode). Episodes are created even when no
 * file exists yet (the scanner links files to them later). Intro/credits markers are never touched. Rows missing
 * from the provider are kept (they may have files) — except after a new identity (`replace`, e.g. "Fix match"),
 * where episodes/seasons of the previous identity that nobody can have used (no file, no watch activity) go.
 */
export async function applySeasonsAndEpisodes(tx: DbOrTx, titleId: string, data: NormalizedTitle, mode: ApplyMode, keys: ImageKeys): Promise<void> {
  if (!data.seasons || !data.episodes) return;
  const seasonNumbers = unique([...data.seasons.map((s) => s.seasonNumber), ...data.episodes.map((e) => e.seasonNumber)]);
  if (!seasonNumbers.length) return;
  const seasonByNumber = new Map(data.seasons.map((s) => [s.seasonNumber, s]));
  const fill = mode === 'fill';
  // fill: stored value first; update: the provider's value with the stored one as fallback; replace: the provider's
  // value (stored values belong to the previous identity).
  const col = (column: { name: string }, stored: unknown) => {
    const incoming = sql`excluded.${sql.identifier(column.name)}`;
    if (mode === 'replace') return incoming;
    return fill ? sql`coalesce(${stored}, ${incoming})` : sql`coalesce(${incoming}, ${stored})`;
  };

  const seasonRows = await tx
    .insert(seasons)
    .values(
      seasonNumbers.map((n) => {
        const s = seasonByNumber.get(n);
        return {
          titleId,
          seasonNumber: n,
          name: s?.name ?? seasonName(n),
          overview: s?.overview ?? null,
          airDate: s?.airDate ?? null,
          posterKey: keyOf(keys, s?.poster),
          tmdbId: s?.tmdbId ?? null,
          tvdbId: s?.tvdbId ?? null,
        };
      }),
    )
    .onConflictDoUpdate({
      target: [seasons.titleId, seasons.seasonNumber],
      set: {
        name: fill ? sql`${seasons.name}` : sql`excluded.name`,
        overview: col(seasons.overview, seasons.overview),
        airDate: col(seasons.airDate, seasons.airDate),
        posterKey: col(seasons.posterKey, seasons.posterKey),
        tmdbId: col(seasons.tmdbId, seasons.tmdbId),
        tvdbId: col(seasons.tvdbId, seasons.tvdbId),
        updatedAt: new Date(),
      },
    })
    .returning({ id: seasons.id, seasonNumber: seasons.seasonNumber });
  const seasonIds = new Map(seasonRows.map((r) => [r.seasonNumber, r.id]));

  const rows = data.episodes.map((e) => ({
    titleId,
    seasonId: seasonIds.get(e.seasonNumber)!,
    seasonNumber: e.seasonNumber,
    episodeNumber: e.episodeNumber,
    name: e.name ?? episodeName(e.episodeNumber),
    overview: e.overview,
    airDate: e.airDate,
    runtimeMinutes: e.runtimeMinutes,
    stillKey: keyOf(keys, e.still),
    tmdbId: e.tmdbId,
    tvdbId: e.tvdbId,
  }));
  for (let i = 0; i < rows.length; i += EPISODE_CHUNK) {
    await tx
      .insert(episodes)
      .values(rows.slice(i, i + EPISODE_CHUNK))
      .onConflictDoUpdate({
        target: [episodes.titleId, episodes.seasonNumber, episodes.episodeNumber],
        set: {
          seasonId: sql`excluded.season_id`,
          // A provider placeholder ("Episode 3") never replaces a real stored name of the same identity.
          name: fill
            ? sql`${episodes.name}`
            : mode === 'replace'
              ? sql`excluded.name`
              : sql`case when excluded.name ~ '^Episode [0-9]+$' and ${episodes.name} !~ '^Episode [0-9]+$' then ${episodes.name} else excluded.name end`,
          overview: col(episodes.overview, episodes.overview),
          airDate: col(episodes.airDate, episodes.airDate),
          runtimeMinutes: col(episodes.runtimeMinutes, episodes.runtimeMinutes),
          stillKey: col(episodes.stillKey, episodes.stillKey),
          tmdbId: col(episodes.tmdbId, episodes.tmdbId),
          tvdbId: col(episodes.tvdbId, episodes.tvdbId),
          updatedAt: new Date(),
        },
      });
  }
  if (mode === 'replace') await pruneStaleEpisodes(tx, titleId, data.episodes, seasonNumbers);
}

/**
 * After a re-identification: delete episodes the new identity doesn't have, unless something refers to them
 * (a media file, resume position, history, a playback session) — those stay so nothing the user can see breaks.
 * Seasons left without episodes that the new identity doesn't have go too.
 */
async function pruneStaleEpisodes(tx: DbOrTx, titleId: string, wanted: NormalizedEpisode[], seasonNumbers: number[]): Promise<void> {
  const keep = new Set(wanted.map((e) => `${e.seasonNumber}x${e.episodeNumber}`));
  const stored = await tx
    .select({ id: episodes.id, s: episodes.seasonNumber, e: episodes.episodeNumber })
    .from(episodes)
    .where(eq(episodes.titleId, titleId));
  const stale = stored.filter((r) => !keep.has(`${r.s}x${r.e}`)).map((r) => r.id);
  for (let i = 0; i < stale.length; i += EPISODE_CHUNK) {
    await tx
      .delete(episodes)
      .where(
        and(
          inArray(episodes.id, stale.slice(i, i + EPISODE_CHUNK)),
          sql`not exists (select 1 from ${mediaFiles} where ${mediaFiles.episodeId} = ${episodes.id})`,
          sql`not exists (select 1 from ${watchProgress} where ${watchProgress.episodeId} = ${episodes.id})`,
          sql`not exists (select 1 from ${watchHistory} where ${watchHistory.episodeId} = ${episodes.id})`,
          sql`not exists (select 1 from ${playbackSessions} where ${playbackSessions.episodeId} = ${episodes.id})`,
        ),
      );
  }
  await tx
    .delete(seasons)
    .where(
      and(
        eq(seasons.titleId, titleId),
        notInArray(seasons.seasonNumber, seasonNumbers),
        sql`not exists (select 1 from ${episodes} where ${episodes.seasonId} = ${seasons.id})`,
      ),
    );
}

/** Does the title already have genres / credits (fill mode keeps them)? One round-trip. */
async function existingRelations(tx: DbOrTx, titleId: string): Promise<{ genres: number; credits: number }> {
  const [g] = await tx.select({ n: count() }).from(titleGenres).where(eq(titleGenres.titleId, titleId));
  const [c] = await tx.select({ n: count() }).from(titleCredits).where(eq(titleCredits.titleId, titleId));
  return { genres: Number(g?.n ?? 0), credits: Number(c?.n ?? 0) };
}

/**
 * Write a fully resolved metadata record for a title in one transaction. Returns false when the title no longer
 * exists (deleted while the providers were being asked).
 *
 * `row` is the title as it was when the refresh started; provider round-trips and downloads take a while, so the
 * row is read again under a lock and merged from that state. If an admin locked the title in the meantime (an
 * edit in the dashboard locks it), the refresh only fills empty fields — unless it was forced.
 */
export async function applyMetadata(
  db: Db,
  input: { row: TitleRow; data: NormalizedTitle; mode: ApplyMode; ctx: FetchContext; keys: ImageKeys; force?: boolean },
): Promise<boolean> {
  const { row, data, ctx, keys } = input;
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(titles).where(eq(titles.id, row.id)).for('update');
    if (!current) return false;
    const mode: ApplyMode = input.mode !== 'fill' && current.isLocked && !row.isLocked && !input.force ? 'fill' : input.mode;
    const existing = mode === 'fill' ? await existingRelations(tx, current.id) : { genres: 0, credits: 0 };
    await tx.update(titles).set(titleUpdate(current, data, mode, ctx, keys)).where(eq(titles.id, current.id));
    if (!(mode === 'fill' && existing.genres > 0) && (data.genres.length || mode === 'replace')) await applyGenres(tx, current.id, data);
    if (!(mode === 'fill' && existing.credits > 0) && (data.credits.length || mode === 'replace')) await applyCredits(tx, current.id, data, keys);
    if (current.type === 'movie') await applyCollection(tx, current.id, data, mode, keys);
    if (current.type === 'show') await applySeasonsAndEpisodes(tx, current.id, data, mode, keys);
    return true;
  });
}
