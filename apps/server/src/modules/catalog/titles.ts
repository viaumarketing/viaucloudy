import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  QUALITY_ORDER,
  type CreditPerson,
  type Episode,
  type PersonDetail,
  type Quality,
  type SeasonEpisodes,
  type SeasonSummary,
  type TitleCard,
  type TitleDetail,
} from '@viaucloudy/contracts';
import {
  collectionItems,
  collections,
  episodes,
  externalSubtitles,
  libraries,
  mediaFiles,
  people,
  seasons,
  titleCredits,
  titleGenres,
  titles,
  watchProgress,
} from '../../db/schema';
import { errors } from '../../lib/errors';
import { mediaFilePlayable, titleVisibility } from '../../services/visibility';
import { cardsInOrder, EMPTY_USER_STATE, loadCards } from './cards';
import { episodeAvailable, episodeOrder, progressDurationMs, progressRatio, type CatalogContext } from './context';
import { playTargetFor } from './episodes';
import { listTitleIds, POPULARITY_KEYS } from './listing';

const CAST_LIMIT = 15;
const CREW_LIMIT = 15;
const CREW_ROLES = ['director', 'creator', 'writer'] as const;
const PERSON_TITLES_LIMIT = 60;

/** The full title row, or 404 when it does not exist or is not visible to this profile/plan. */
export async function visibleTitleOr404(ctx: CatalogContext, id: string) {
  const [row] = await ctx.db
    .select({ title: titles })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    // "Coming soon" titles have a page too (with the release date, without Play).
    .where(and(eq(titles.id, id), ...titleVisibility(ctx.viewer, { includeUpcoming: true })))
    .limit(1);
  if (!row) throw errors.notFound('Title');
  return row.title;
}

// ---- media facts (qualities, languages) -----------------------------------------------------------------

/** Rank of a file's resolution: 1=480p .. 4=2160p (scope/4:3 aware: either dimension may qualify). */
const qualityRank = sql`case
    when coalesce(f.width, 0) >= 3200 or coalesce(f.height, 0) >= 1800 then 4
    when coalesce(f.width, 0) >= 1600 or coalesce(f.height, 0) >= 900 then 3
    when coalesce(f.width, 0) >= 1100 or coalesce(f.height, 0) >= 650 then 2
    when coalesce(f.width, 0) > 0 or coalesce(f.height, 0) > 0 then 1
    else 0 end`;

/**
 * Best resolution + distinct audio/subtitle languages across the playable files of a movie (its own files) or
 * a show (every episode's files), in one statement. Subtitles include sidecar files. Files that failed to probe
 * are left out: playback never picks them, and a failed re-probe leaves their old stream facts in place.
 */
async function mediaFacts(ctx: CatalogContext, title: { id: string; type: 'movie' | 'show' }) {
  const fileFilter =
    title.type === 'movie'
      ? sql`${mediaFiles.titleId} = ${title.id} and ${mediaFiles.episodeId} is null`
      : sql`${mediaFiles.episodeId} in (select ${episodes.id} from ${episodes} where ${episodes.titleId} = ${title.id})`;
  const result = await ctx.db.execute<{ best: number | null; audio: string[]; subs: string[] }>(sql`
    with f as (
      select ${mediaFiles.id} as id, ${mediaFiles.width} as width, ${mediaFiles.height} as height,
        ${mediaFiles.audioStreams} as audio_streams, ${mediaFiles.subtitleStreams} as subtitle_streams
      from ${mediaFiles}
      where ${fileFilter} and ${mediaFilePlayable()}
    )
    select
      (select max(${qualityRank}) from f) as best,
      array(
        select distinct a->>'language' from f cross join lateral jsonb_array_elements(f.audio_streams) a
        where coalesce(a->>'language', '') <> '' order by 1
      ) as audio,
      array(
        select distinct lang from (
          select s->>'language' as lang from f cross join lateral jsonb_array_elements(f.subtitle_streams) s
          union all
          select ${externalSubtitles.language} from ${externalSubtitles} where ${externalSubtitles.mediaFileId} in (select id from f)
        ) x where coalesce(lang, '') <> '' order by 1
      ) as subs
  `);
  const row = result.rows[0];
  return { bestRank: row?.best ?? 0, audio: row?.audio ?? [], subs: row?.subs ?? [] };
}

/** Qualities up to the best file's resolution, capped by the plan (empty when no file reports a resolution). */
export function availableQualities(bestRank: number, cap: Quality): Quality[] {
  if (bestRank <= 0) return [];
  const top = Math.min(bestRank - 1, QUALITY_ORDER.indexOf(cap));
  return QUALITY_ORDER.slice(0, top + 1);
}

// ---- detail ---------------------------------------------------------------------------------------------

async function credits(ctx: CatalogContext, titleId: string): Promise<{ cast: CreditPerson[]; crew: CreditPerson[] }> {
  const rows = await ctx.db
    .select({
      id: people.id,
      name: people.name,
      role: titleCredits.role,
      character: titleCredits.character,
      profileImage: people.profileKey,
    })
    .from(titleCredits)
    .innerJoin(people, eq(people.id, titleCredits.personId))
    .where(and(eq(titleCredits.titleId, titleId), inArray(titleCredits.role, ['cast', ...CREW_ROLES])))
    .orderBy(asc(titleCredits.sortOrder), asc(people.name));
  const cast = rows.filter((r) => r.role === 'cast').slice(0, CAST_LIMIT);
  const crew = CREW_ROLES.flatMap((role) => rows.filter((r) => r.role === role)).slice(0, CREW_LIMIT);
  return { cast, crew };
}

/** The later of a season's and its show's release dates, when still in the future (ISO); else null. */
export function pendingRelease(now: Date, ...dates: Array<Date | null | undefined>): string | null {
  const future = dates.filter((d): d is Date => !!d && d.getTime() > now.getTime());
  if (future.length === 0) return null;
  return new Date(Math.max(...future.map((d) => d.getTime()))).toISOString();
}

/** Seasons that have episodes, in order with specials (season 0) last. */
async function seasonSummaries(
  ctx: CatalogContext,
  title: { id: string; availableFrom?: Date | null },
  seasonNumber?: number,
): Promise<SeasonSummary[]> {
  const titleId = title.id;
  const rows = await ctx.db
    .select({
      id: seasons.id,
      seasonNumber: seasons.seasonNumber,
      name: seasons.name,
      airDate: seasons.airDate,
      poster: seasons.posterKey,
      seasonAvailableFrom: seasons.availableFrom,
      episodeCount: sql<number>`count(${episodes.id})::int`,
    })
    .from(seasons)
    .innerJoin(episodes, eq(episodes.seasonId, seasons.id))
    // Seasons hidden by an admin are not shown (their episodes are unavailable too, see episodeAvailable).
    .where(and(eq(seasons.titleId, titleId), eq(seasons.isHidden, false), seasonNumber === undefined ? undefined : eq(seasons.seasonNumber, seasonNumber)))
    .groupBy(seasons.id)
    .orderBy(sql`${seasons.seasonNumber} = 0`, asc(seasons.seasonNumber));
  return rows.map(({ seasonAvailableFrom, ...r }) => ({
    ...r,
    availableFrom: pendingRelease(ctx.now, seasonAvailableFrom, title.availableFrom),
  }));
}

async function titleCollections(ctx: CatalogContext, titleId: string) {
  return ctx.db
    .select({ id: collections.id, name: collections.name })
    .from(collectionItems)
    .innerJoin(collections, eq(collections.id, collectionItems.collectionId))
    .where(eq(collectionItems.titleId, titleId))
    .orderBy(asc(collections.sortOrder), asc(collections.name));
}

/** GET /titles/{id} */
export async function titleDetail(ctx: CatalogContext, id: string): Promise<TitleDetail> {
  const t = await visibleTitleOr404(ctx, id);
  const [cards, people, seasonList, playTarget, facts, colls] = await Promise.all([
    loadCards(ctx, [t.id]),
    credits(ctx, t.id),
    t.type === 'show' ? seasonSummaries(ctx, t) : Promise.resolve([]),
    playTargetFor(ctx, t),
    mediaFacts(ctx, t),
    titleCollections(ctx, t.id),
  ]);
  const card = cards.get(t.id);
  if (!card) throw errors.notFound('Title');
  return {
    ...card,
    userState: card.userState ?? EMPTY_USER_STATE,
    overview: t.overview,
    tagline: t.tagline,
    originalTitle: t.originalTitle,
    releaseDate: t.releaseDate,
    endDate: t.endDate,
    status: t.status,
    countries: t.countries,
    studios: t.studios,
    voteAverage: t.voteAverage,
    trailerYoutubeKey: t.trailerYoutubeKey,
    cast: people.cast,
    crew: people.crew,
    seasons: seasonList,
    playTarget,
    availableQualities: availableQualities(facts.bestRank, ctx.maxQuality),
    audioLanguages: facts.audio,
    subtitleLanguages: facts.subs,
    collections: colls,
  };
}

/** GET /titles/{id}/seasons/{seasonNumber} */
export async function seasonEpisodes(ctx: CatalogContext, id: string, seasonNumber: number): Promise<SeasonEpisodes> {
  const t = await visibleTitleOr404(ctx, id);
  if (t.type !== 'show') throw errors.notFound('Season');
  const [season] = await seasonSummaries(ctx, t, seasonNumber);
  if (!season) throw errors.notFound('Season');
  const rows = await ctx.db
    .select({
      id: episodes.id,
      titleId: episodes.titleId,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      name: episodes.name,
      overview: episodes.overview,
      airDate: episodes.airDate,
      runtimeMinutes: episodes.runtimeMinutes,
      still: episodes.stillKey,
      available: sql<boolean>`${episodeAvailable()}`,
      positionMs: watchProgress.positionMs,
      durationMs: progressDurationMs(watchProgress, sql`coalesce(${episodes.runtimeMinutes}, ${t.runtimeMinutes})`),
      completed: watchProgress.completed,
      watchedAt: watchProgress.watchedAt,
    })
    .from(episodes)
    .leftJoin(
      watchProgress,
      and(eq(watchProgress.episodeId, episodes.id), eq(watchProgress.profileId, ctx.viewer.profileId)),
    )
    .where(and(eq(episodes.titleId, t.id), eq(episodes.seasonNumber, seasonNumber)))
    .orderBy(...episodeOrder());
  const list: Episode[] = rows.map((r) => {
    const started = r.positionMs !== null;
    const progress = !started ? null : r.completed ? 1 : progressRatio(r.positionMs!, r.durationMs);
    return {
      id: r.id,
      titleId: r.titleId,
      seasonNumber: r.seasonNumber,
      episodeNumber: r.episodeNumber,
      name: r.name,
      overview: r.overview,
      airDate: r.airDate,
      runtimeMinutes: r.runtimeMinutes,
      still: r.still,
      available: r.available,
      availableFrom: season.availableFrom ?? null,
      progress,
      positionMs: started ? r.positionMs : null,
      completed: r.completed ?? false,
      watched: (r.completed ?? false) || r.watchedAt !== null,
    };
  });
  return { season, episodes: list };
}

/**
 * GET /titles/{id}/similar — titles sharing the most genres, same type first, then popularity. Titles with no
 * genre in common still fill the list (by type + popularity) so the row is never empty for small libraries.
 */
export async function similarTitles(ctx: CatalogContext, id: string, limit: number): Promise<TitleCard[]> {
  const t = await visibleTitleOr404(ctx, id);
  const overlap = sql`(select count(*)::int from ${titleGenres} where ${titleGenres.titleId} = ${titles.id}
    and ${titleGenres.genreId} in (select src.genre_id from ${titleGenres} as src where src.title_id = ${t.id}))`;
  const sameType = sql`(case when ${titles.type} = ${t.type} then 1 else 0 end)`;
  const page = await listTitleIds(
    ctx,
    {
      where: [ne(titles.id, t.id)],
      keys: [
        { expr: overlap, dir: 'desc', cast: 'int4' },
        { expr: sameType, dir: 'desc', cast: 'int4' },
        ...POPULARITY_KEYS,
      ],
    },
    { limit },
  );
  return cardsInOrder(ctx, page.ids);
}

/** GET /people/{id} — 404 when the person has no title visible to this profile. */
export async function personDetail(ctx: CatalogContext, id: string): Promise<PersonDetail> {
  const person = await ctx.db.query.people.findFirst({ where: eq(people.id, id) });
  if (!person) throw errors.notFound('Person');
  const page = await listTitleIds(
    ctx,
    {
      where: [
        sql`exists (select 1 from ${titleCredits} where ${titleCredits.titleId} = ${titles.id} and ${titleCredits.personId} = ${person.id})`,
      ],
      keys: POPULARITY_KEYS,
    },
    { limit: PERSON_TITLES_LIMIT },
  );
  if (!page.ids.length) throw errors.notFound('Person');
  return { id: person.id, name: person.name, profileImage: person.profileKey, titles: await cardsInOrder(ctx, page.ids) };
}
