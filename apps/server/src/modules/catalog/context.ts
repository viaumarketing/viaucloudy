import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { CatalogType, Quality } from '@viaucloudy/contracts';
import type { Db } from '../../db/client';
import { episodes, mediaFiles, seasons, titles } from '../../db/schema';
import { mediaFilePlayable, type Viewer } from '../../services/visibility';

/** Everything a catalog query needs to know about the caller. Built once per request. */
export interface CatalogContext {
  db: Db;
  viewer: Viewer;
  profileName: string;
  /** Plan quality cap (caps `availableQualities`). */
  maxQuality: Quality;
  /** Request time — every time window (badges, "new" rows, Top 10) is computed against it. */
  now: Date;
}

export const DAY_MS = 86_400_000;

/** Window for the "Recently Added" / "New Episodes" badges and the New Episodes row. */
export const BADGE_WINDOW_DAYS = 14;
/** New media arriving at least this long after the title was added counts as "new episodes". */
export const NEW_EPISODES_MIN_GAP_MS = DAY_MS;
/** Titles added within this window appear in "New Releases". */
export const NEW_RELEASES_WINDOW_DAYS = 60;
/** Top 10 counts plays of the last N days. */
export const TOP10_WINDOW_DAYS = 7;

export const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);

/** `titles.type` condition for a catalog type filter (undefined = no filter). */
export function typeCondition(type: CatalogType): SQL | undefined {
  if (type === 'movies') return eq(titles.type, 'movie');
  if (type === 'shows') return eq(titles.type, 'show');
  return undefined;
}

/** `episodes` or an alias of it (`alias(episodes, 'next_ep')`). */
type EpisodeTable = { id: AnyColumn; seasonNumber: AnyColumn; episodeNumber: AnyColumn };

/**
 * The episode (of table/alias `ep`) has at least one playable media file (present and probed without error), and
 * neither its season nor its show has a release date in the future ("coming soon").
 */
export const episodeAvailable = (ep: EpisodeTable = episodes): SQL =>
  sql`(exists (select 1 from ${mediaFiles} where ${mediaFiles.episodeId} = ${ep.id} and ${mediaFilePlayable()})
    and not exists (
      select 1 from ${episodes} as rel_ep
      join ${seasons} as rel_season on rel_season.id = rel_ep.season_id
      join ${titles} as rel_title on rel_title.id = rel_ep.title_id
      where rel_ep.id = ${ep.id} and (rel_season.is_hidden or rel_season.available_from > now() or rel_title.available_from > now())
    ))`;

/**
 * `next` comes after episode (`season`, `episode`) in viewing order. Regular seasons advance into later
 * seasons; specials (season 0) only advance to later specials — finishing a show never rolls into specials.
 */
export const episodeIsAfter = (next: EpisodeTable, season: SQL | AnyColumn | number, episode: SQL | AnyColumn | number): SQL =>
  sql`(case when ${season} = 0
        then ${next.seasonNumber} = 0 and ${next.episodeNumber} > ${episode}
        else ${next.seasonNumber} > 0 and (${next.seasonNumber}, ${next.episodeNumber}) > (${season}, ${episode})
      end)`;

/** Viewing order of episodes: regular seasons first, specials last. */
export const episodeOrder = (ep: EpisodeTable = episodes): SQL[] => [
  sql`${ep.seasonNumber} = 0`,
  sql`${ep.seasonNumber}`,
  sql`${ep.episodeNumber}`,
];

/**
 * Duration a progress row is measured against: the stored duration, else the longest playable file of the
 * movie / episode, else the metadata runtime, else 0. Playback stores 0 when ffprobe reported no duration —
 * this keeps card progress, episode lists and Continue Watching consistent for such files.
 */
export const progressDurationMs = (
  p: { durationMs: SQL | AnyColumn; titleId: SQL | AnyColumn; episodeId: SQL | AnyColumn },
  runtimeMinutes: SQL | AnyColumn,
): SQL<number> =>
  sql<number>`coalesce(
    nullif(${p.durationMs}, 0),
    case when ${p.episodeId} is null
      then (select nullif(max(${mediaFiles.durationMs}), 0) from ${mediaFiles}
        where ${mediaFiles.titleId} = ${p.titleId} and ${mediaFiles.episodeId} is null and ${mediaFilePlayable()})
      else (select nullif(max(${mediaFiles.durationMs}), 0) from ${mediaFiles}
        where ${mediaFiles.episodeId} = ${p.episodeId} and ${mediaFilePlayable()})
    end,
    ${runtimeMinutes} * 60000,
    0)::int`;

/** Progress ratio 0..1 (0 when the duration is unknown). */
export const progressRatio = (positionMs: number, durationMs: number): number =>
  durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

/** "S2:E5" */
export const episodeCode = (seasonNumber: number, episodeNumber: number): string => `S${seasonNumber}:E${episodeNumber}`;

/** "S2:E5 · Episode name" */
export const episodeLabel = (seasonNumber: number, episodeNumber: number, name: string | null): string =>
  name ? `${episodeCode(seasonNumber, episodeNumber)} · ${name}` : episodeCode(seasonNumber, episodeNumber);

/**
 * Postgres date literal for a JS date, as a calendar day in the server's time zone (`TZ` in .env, e.g.
 * America/Toronto): "today", "this week" and the daily home-screen pick change at local midnight, not at UTC's.
 */
export const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
