import { and, eq, exists, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { episodes, libraries, mediaFiles, seasons, titles } from '../db/schema';

/**
 * Who is looking: the selected profile's maturity cap + the plan's library allow-list.
 * Build it from `request.profile` and `request.entitlements` (see `viewerFromRequest`).
 */
export interface Viewer {
  profileId: string;
  maxMaturity: number;
  /** null = all libraries. Empty array = nothing visible. */
  libraryIds: string[] | null;
  isKids: boolean;
}

export function viewerFromRequest(request: {
  profile: { id: string; maturityLevel: number; isKids: boolean } | null;
  entitlements: { libraryIds: string[] | null } | null;
}): Viewer {
  if (!request.profile || !request.entitlements) throw new Error('viewerFromRequest requires requireProfile + requireEntitlement');
  return {
    profileId: request.profile.id,
    maxMaturity: request.profile.maturityLevel,
    libraryIds: request.entitlements.libraryIds,
    isKids: request.profile.isKids,
  };
}

/**
 * A media file (row of `media_files`, unaliased) playback can serve: present on disk and probed without error.
 * The same rule as playback's file selection, so the catalog never offers Play for a file /playback/start rejects
 * (a file ffprobe could not read has unknown codecs / duration). A later successful re-probe makes it playable.
 */
export const mediaFilePlayable = (): SQL => sql`(${mediaFiles.isMissing} = false and ${mediaFiles.probeError} is null)`;

/** The title's own release date (admin "Coming soon") has passed, or it has none. */
export const titleReleased = (): SQL => sql`(${titles.availableFrom} is null or ${titles.availableFrom} <= now())`;

/** The season (of the episode in the outer query, by `seasons.id` column `seasonId`) is released. */
const seasonReleased = (seasonId: SQL | typeof episodes.seasonId): SQL =>
  sql`not exists (select 1 from ${seasons} where ${seasons.id} = ${seasonId} and ${seasons.availableFrom} > now())`;

/** The season (by id) is not hidden by an admin. */
export const seasonShown = (seasonId: SQL | typeof episodes.seasonId): SQL =>
  sql`not exists (select 1 from ${seasons} where ${seasons.id} = ${seasonId} and ${seasons.isHidden})`;

/**
 * A movie/episode is playable when it has at least one playable media file (see `mediaFilePlayable`). Episodes of a
 * season with a future release date do not count, unless `includeUnreleased` (the title is then "coming soon").
 */
export const titleHasPlayableMedia = (opts: { includeUnreleased?: boolean } = {}): SQL =>
  or(
    exists(
      sql`(select 1 from ${mediaFiles} where ${mediaFiles.titleId} = ${titles.id} and ${mediaFilePlayable()} and ${mediaFiles.episodeId} is null)`,
    ),
    exists(
      sql`(select 1 from ${mediaFiles} inner join ${episodes} on ${episodes.id} = ${mediaFiles.episodeId} where ${episodes.titleId} = ${titles.id} and ${mediaFilePlayable()} and ${seasonShown(episodes.seasonId)}${
        opts.includeUnreleased ? sql`` : sql` and ${seasonReleased(episodes.seasonId)}`
      })`,
    ),
  )!;

/**
 * The title is "coming soon": visible with `includeUpcoming`, but its own release date is in the future, or (shows)
 * every season with playable episodes is.
 */
/**
 * When the title next becomes (more) available: its own future release date, else (shows) the earliest future
 * release date of a season that has playable episodes. NULL when nothing is scheduled.
 */
export const nextReleaseAt = (): SQL =>
  sql`(case when ${titles.availableFrom} > now() then ${titles.availableFrom} else (
    select min(rel_s.available_from) from ${seasons} as rel_s
    where rel_s.title_id = ${titles.id} and rel_s.available_from > now() and not rel_s.is_hidden
      and exists (
        select 1 from ${episodes} as rel_e join ${mediaFiles} as rel_f on rel_f.episode_id = rel_e.id
        where rel_e.season_id = rel_s.id and rel_f.is_missing = false and rel_f.probe_error is null
      )
  ) end)`;

/** Season number of `nextReleaseAt` (null when the title itself is scheduled, or nothing is). */
export const nextReleaseSeason = (): SQL =>
  sql`(case when ${titles.availableFrom} > now() then null else (
    select rel_s.season_number from ${seasons} as rel_s
    where rel_s.title_id = ${titles.id} and rel_s.available_from > now() and not rel_s.is_hidden
      and exists (
        select 1 from ${episodes} as rel_e join ${mediaFiles} as rel_f on rel_f.episode_id = rel_e.id
        where rel_e.season_id = rel_s.id and rel_f.is_missing = false and rel_f.probe_error is null
      )
    order by rel_s.available_from, rel_s.season_number limit 1
  ) end)`;

export const titleUpcoming = (): SQL => sql`not (${titleReleased()} and ${titleHasPlayableMedia()})`;

/**
 * WHERE conditions that every catalog / playback query on `titles` must apply.
 * Usage: db.select().from(titles).innerJoin(libraries, eq(libraries.id, titles.libraryId)).where(and(...titleVisibility(viewer), ...))
 * (The libraries join is required — the predicate checks libraries.is_enabled.)
 */
export function titleVisibility(viewer: Viewer, opts: { includeUpcoming?: boolean } = {}): SQL[] {
  const conds: SQL[] = [
    eq(titles.isHidden, false),
    lte(titles.maturityLevel, viewer.maxMaturity),
    eq(libraries.isEnabled, true),
    // Released content only, unless "coming soon" titles are wanted too (title page, search, My List, Coming Soon).
    ...(opts.includeUpcoming ? [titleHasPlayableMedia({ includeUnreleased: true })] : [titleReleased(), titleHasPlayableMedia()]),
  ];
  if (viewer.libraryIds !== null) {
    conds.push(viewer.libraryIds.length ? inArray(titles.libraryId, viewer.libraryIds) : sql`false`);
  }
  return conds;
}

/** Convenience single-title check (used by details / playback). */
export async function isTitleVisible(
  db: DbOrTx,
  titleId: string,
  viewer: Viewer,
  opts: { includeUpcoming?: boolean } = {},
): Promise<boolean> {
  const rows = await db
    .select({ id: titles.id })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(eq(titles.id, titleId), ...titleVisibility(viewer, opts)))
    .limit(1);
  return rows.length > 0;
}
