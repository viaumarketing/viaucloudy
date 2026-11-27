import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { TestContext, TestUser } from '../../../test/helpers';
import {
  collectionItems,
  collections,
  episodes,
  externalSubtitles,
  genres,
  libraries,
  mediaFiles,
  people,
  planLibraries,
  plans,
  profiles,
  seasons,
  subscriptions,
  titleCredits,
  titleGenres,
  titles,
  watchHistory,
  watchProgress,
  type AudioStreamInfo,
  type SubtitleStreamInfo,
} from '../../db/schema';

/**
 * Test-only factories for the catalog module: rows are inserted directly (no scanner / metadata providers), so
 * each test describes exactly the catalog state it needs.
 */

export const DAY_MS = 86_400_000;
export const daysAgo = (n: number): Date => new Date(Date.now() - n * DAY_MS);
export const daysFromNow = (n: number): Date => new Date(Date.now() + n * DAY_MS);
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

type LibraryRow = typeof libraries.$inferSelect;
type TitleRow = typeof titles.$inferSelect;
type EpisodeRow = typeof episodes.$inferSelect;

export async function seedLibrary(
  t: TestContext,
  values: Partial<typeof libraries.$inferInsert> & { type: 'movies' | 'shows' },
): Promise<LibraryRow> {
  const [row] = await t.db
    .insert(libraries)
    .values({
      name: values.type === 'movies' ? 'Movies' : 'Shows',
      paths: [`/media/${values.type}-${randomUUID().slice(0, 8)}`],
      metadataProvider: values.type === 'movies' ? 'tmdb' : 'tvdb',
      ...values,
    })
    .returning();
  return row!;
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export async function ensureGenre(t: TestContext, name: string): Promise<typeof genres.$inferSelect> {
  const slug = slugOf(name);
  const existing = await t.db.query.genres.findFirst({ where: eq(genres.slug, slug) });
  if (existing) return existing;
  const [row] = await t.db.insert(genres).values({ name, slug }).returning();
  return row!;
}

export interface FileSpec {
  width?: number;
  height?: number;
  durationMs?: number;
  /** Audio track languages (null = undetermined). */
  audio?: Array<string | null>;
  /** Embedded subtitle languages. */
  subs?: string[];
  /** Sidecar subtitle languages. */
  externalSubs?: string[];
  missing?: boolean;
  /** ffprobe failure message: the file is present but unreadable (never playable). */
  probeError?: string;
}

export async function seedFile(
  t: TestContext,
  libraryId: string,
  link: { titleId: string; episodeId?: string | null },
  spec: FileSpec = {},
): Promise<typeof mediaFiles.$inferSelect> {
  const audioStreams: AudioStreamInfo[] = (spec.audio ?? ['en']).map((language, index) => ({
    index: index + 1,
    codec: 'aac',
    language,
    title: null,
    channels: 2,
    channelLayout: 'stereo',
    bitrate: 128_000,
    isDefault: index === 0,
  }));
  const subtitleStreams: SubtitleStreamInfo[] = (spec.subs ?? []).map((language, i) => ({
    index: audioStreams.length + 1 + i,
    codec: 'subrip',
    language,
    title: null,
    isDefault: false,
    isForced: false,
    isHearingImpaired: false,
    isText: true,
  }));
  const path = `/media/test/${randomUUID()}.mkv`;
  const [file] = await t.db
    .insert(mediaFiles)
    .values({
      libraryId,
      titleId: link.titleId,
      episodeId: link.episodeId ?? null,
      path,
      sizeBytes: 1_000_000,
      mtimeMs: Date.now(),
      container: 'matroska,webm',
      durationMs: spec.durationMs ?? 6_000_000,
      videoCodec: 'h264',
      width: spec.width ?? 1920,
      height: spec.height ?? 1080,
      audioStreams,
      subtitleStreams,
      matchStatus: 'matched',
      isMissing: spec.missing ?? false,
      probeError: spec.probeError ?? null,
    })
    .returning();
  for (const language of spec.externalSubs ?? []) {
    await t.db.insert(externalSubtitles).values({ mediaFileId: file!.id, path: `${path}.${language}.srt`, format: 'srt', language });
  }
  return file!;
}

export interface TitleSpec {
  title: string;
  originalTitle?: string | null;
  year?: number | null;
  maturityLevel?: number;
  contentRating?: string | null;
  popularity?: number;
  genres?: string[];
  addedAt?: Date;
  lastMediaAddedAt?: Date | null;
  /** Default true. */
  backdrop?: boolean;
  isHidden?: boolean;
  overview?: string | null;
  tagline?: string | null;
  runtimeMinutes?: number | null;
  trailerYoutubeKey?: string | null;
}

async function insertTitle(t: TestContext, lib: LibraryRow, type: 'movie' | 'show', spec: TitleSpec): Promise<TitleRow> {
  const key = randomUUID().slice(0, 8);
  const addedAt = spec.addedAt ?? daysAgo(30);
  const [row] = await t.db
    .insert(titles)
    .values({
      libraryId: lib.id,
      type,
      title: spec.title,
      originalTitle: spec.originalTitle ?? null,
      sortTitle: spec.title.replace(/^(the|a|an)\s+/i, ''),
      year: spec.year === undefined ? 2010 : spec.year,
      maturityLevel: spec.maturityLevel ?? 13,
      contentRating: spec.contentRating ?? null,
      popularity: spec.popularity ?? 10,
      overview: spec.overview === undefined ? `${spec.title} overview` : spec.overview,
      tagline: spec.tagline ?? null,
      runtimeMinutes: spec.runtimeMinutes === undefined ? (type === 'movie' ? 120 : 45) : spec.runtimeMinutes,
      trailerYoutubeKey: spec.trailerYoutubeKey ?? null,
      posterKey: `poster-${key}`,
      backdropKey: spec.backdrop === false ? null : `backdrop-${key}`,
      thumbKey: `thumb-${key}`,
      logoKey: null,
      folderPath: `/media/${type}/${key}`,
      metadataStatus: 'matched',
      isHidden: spec.isHidden ?? false,
      addedAt,
      lastMediaAddedAt: spec.lastMediaAddedAt === undefined ? addedAt : spec.lastMediaAddedAt,
    })
    .returning();
  for (const [i, name] of (spec.genres ?? []).entries()) {
    const g = await ensureGenre(t, name);
    await t.db.insert(titleGenres).values({ titleId: row!.id, genreId: g.id, sortOrder: i });
  }
  return row!;
}

export interface MovieSpec extends TitleSpec {
  /** Default true: one present media file. False = metadata only (not playable). */
  playable?: boolean;
  file?: FileSpec;
}

export async function seedMovie(t: TestContext, lib: LibraryRow, spec: MovieSpec): Promise<TitleRow> {
  const row = await insertTitle(t, lib, 'movie', spec);
  if (spec.playable !== false) await seedFile(t, lib.id, { titleId: row.id }, spec.file);
  return row;
}

export interface SeasonSpec {
  number: number;
  episodes: number;
  /** Episode numbers that have no media file (metadata only). */
  withoutFiles?: number[];
  /** Episode numbers whose only file failed to probe (present but unreadable). */
  unreadableFiles?: number[];
  /** Episode number → air date (YYYY-MM-DD). */
  airDates?: Record<number, string>;
  name?: string;
}

export interface ShowSpec extends TitleSpec {
  seasons: SeasonSpec[];
  /** Applied to every episode file. */
  file?: FileSpec;
  /** Empty seasons (no episode rows) to create as well. */
  emptySeasons?: number[];
}

export interface SeededShow {
  show: TitleRow;
  /** Episode by "S{season}E{episode}" (e.g. ep(1, 2)). */
  ep(season: number, episode: number): EpisodeRow;
  episodes: EpisodeRow[];
}

export async function seedShow(t: TestContext, lib: LibraryRow, spec: ShowSpec): Promise<SeededShow> {
  const show = await insertTitle(t, lib, 'show', spec);
  const all: EpisodeRow[] = [];
  for (const s of spec.seasons) {
    const [season] = await t.db
      .insert(seasons)
      .values({ titleId: show.id, seasonNumber: s.number, name: s.name ?? (s.number === 0 ? 'Specials' : `Season ${s.number}`) })
      .returning();
    for (let e = 1; e <= s.episodes; e++) {
      const [episode] = await t.db
        .insert(episodes)
        .values({
          titleId: show.id,
          seasonId: season!.id,
          seasonNumber: s.number,
          episodeNumber: e,
          name: `Episode ${s.number}.${e}`,
          runtimeMinutes: 45,
          airDate: s.airDates?.[e] ?? null,
          stillKey: `still-${s.number}-${e}`,
        })
        .returning();
      all.push(episode!);
      if (!s.withoutFiles?.includes(e)) {
        const file = s.unreadableFiles?.includes(e) ? { ...spec.file, probeError: 'ffprobe: invalid data' } : spec.file;
        await seedFile(t, lib.id, { titleId: show.id, episodeId: episode!.id }, file);
      }
    }
  }
  for (const n of spec.emptySeasons ?? []) {
    await t.db.insert(seasons).values({ titleId: show.id, seasonNumber: n, name: `Season ${n}` });
  }
  const ep = (season: number, episode: number) => {
    const found = all.find((x) => x.seasonNumber === season && x.episodeNumber === episode);
    if (!found) throw new Error(`No S${season}E${episode} in ${show.title}`);
    return found;
  };
  return { show, ep, episodes: all };
}

export async function seedProgress(
  t: TestContext,
  values: {
    profileId: string;
    titleId: string;
    episodeId?: string | null;
    positionMs: number;
    durationMs?: number;
    completed?: boolean;
    hidden?: boolean;
    updatedAt?: Date;
  },
): Promise<void> {
  await t.db.insert(watchProgress).values({
    profileId: values.profileId,
    titleId: values.titleId,
    episodeId: values.episodeId ?? null,
    positionMs: values.positionMs,
    durationMs: values.durationMs ?? 6_000_000,
    completed: values.completed ?? false,
    hiddenFromContinue: values.hidden ?? false,
    updatedAt: values.updatedAt ?? new Date(),
  });
}

export async function seedHistory(
  t: TestContext,
  values: { profileId: string; titleId: string; episodeId?: string | null; watchedAt?: Date; watchedMs?: number },
): Promise<void> {
  await t.db.insert(watchHistory).values({
    profileId: values.profileId,
    titleId: values.titleId,
    episodeId: values.episodeId ?? null,
    watchedAt: values.watchedAt ?? new Date(),
    watchedMs: values.watchedMs ?? 3_600_000,
  });
}

export async function seedPerson(t: TestContext, name: string, profileKey: string | null = null) {
  const [row] = await t.db.insert(people).values({ name, profileKey }).returning();
  return row!;
}

export async function seedCredit(
  t: TestContext,
  titleId: string,
  personId: string,
  role: 'cast' | 'director' | 'creator' | 'writer' | 'producer',
  opts: { character?: string; sortOrder?: number } = {},
): Promise<void> {
  await t.db.insert(titleCredits).values({ titleId, personId, role, character: opts.character ?? null, sortOrder: opts.sortOrder ?? 0 });
}

export async function seedCollection(
  t: TestContext,
  values: { name: string; showOnHome?: boolean; sortOrder?: number; titleIds: string[] },
) {
  const [row] = await t.db
    .insert(collections)
    .values({
      name: values.name,
      slug: `${slugOf(values.name)}-${randomUUID().slice(0, 6)}`,
      showOnHome: values.showOnHome ?? true,
      sortOrder: values.sortOrder ?? 0,
    })
    .returning();
  for (const [i, titleId] of values.titleIds.entries()) {
    await t.db.insert(collectionItems).values({ collectionId: row!.id, titleId, sortOrder: i });
  }
  return row!;
}

/** Restrict the user's current plan to `libraryIds`. */
export async function restrictPlanLibraries(t: TestContext, userId: string, libraryIds: string[]): Promise<void> {
  const sub = await t.db.query.subscriptions.findFirst({ where: eq(subscriptions.userId, userId) });
  if (!sub) throw new Error('user has no subscription');
  await t.db.update(plans).set({ restrictLibraries: true }).where(eq(plans.id, sub.planId));
  for (const libraryId of libraryIds) await t.db.insert(planLibraries).values({ planId: sub.planId, libraryId });
  t.app.services.entitlements.invalidate(userId);
}

/** Set the user's plan quality cap. */
export async function setPlanQuality(t: TestContext, userId: string, maxQuality: '480p' | '720p' | '1080p' | '2160p'): Promise<void> {
  const sub = await t.db.query.subscriptions.findFirst({ where: eq(subscriptions.userId, userId) });
  if (!sub) throw new Error('user has no subscription');
  await t.db.update(plans).set({ maxQuality }).where(eq(plans.id, sub.planId));
  t.app.services.entitlements.invalidate(userId);
}

/** A second profile on the same account, with an access token that selects it. */
export async function addProfile(
  t: TestContext,
  user: TestUser,
  values: Partial<typeof profiles.$inferInsert> = {},
): Promise<{ profileId: string; token: string }> {
  const [profile] = await t.db
    .insert(profiles)
    .values({ userId: user.user.id, name: `Extra ${randomUUID().slice(0, 6)}`, ...values })
    .returning();
  const token = await t.app.services.tokens.signAccess({
    sub: user.user.id,
    role: user.user.role,
    sid: user.sessionId,
    did: user.deviceId,
    pid: profile!.id,
  });
  return { profileId: profile!.id, token };
}

/** `t.app.inject` shortcut for catalog tests. */
export function requester(t: TestContext) {
  return (method: 'GET' | 'PUT' | 'DELETE' | 'POST', url: string, token?: string, payload?: unknown) =>
    t.app.inject({ method, url: `/api/v1${url}`, payload: payload as object, headers: token ? t.bearer(token) : {} });
}
