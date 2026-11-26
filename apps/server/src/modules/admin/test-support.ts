import { randomUUID } from 'node:crypto';
import type { TestContext, TestUser } from '../../../test/helpers';
import { episodes, libraries, mediaFiles, playbackSessions, seasons, titles, watchHistory } from '../../db/schema';

/** Test-only seeding helpers for the admin module (rows inserted directly, no scanner / metadata). */

type LibraryRow = typeof libraries.$inferSelect;
type TitleInsert = typeof titles.$inferInsert;
type FileInsert = Partial<typeof mediaFiles.$inferInsert>;

let seq = 0;
const next = () => ++seq;

export async function seedLibrary(t: TestContext, type: 'movies' | 'shows' = 'movies', values: Partial<typeof libraries.$inferInsert> = {}) {
  const [lib] = await t.db
    .insert(libraries)
    .values({
      name: `${type === 'movies' ? 'Movies' : 'Shows'} ${next()}`,
      type,
      paths: [`/media/${type}-${seq}`],
      metadataProvider: type === 'movies' ? 'tmdb' : 'tvdb',
      ...values,
    })
    .returning();
  return lib!;
}

export async function seedFile(t: TestContext, lib: LibraryRow, values: FileInsert = {}) {
  const [file] = await t.db
    .insert(mediaFiles)
    .values({
      libraryId: lib.id,
      path: `${lib.paths[0]}/file-${next()}-${randomUUID().slice(0, 8)}.mkv`,
      sizeBytes: 1_000_000,
      mtimeMs: 1_700_000_000_000,
      container: 'matroska,webm',
      durationMs: 600_000,
      videoCodec: 'h264',
      width: 1920,
      height: 1080,
      matchStatus: 'matched',
      ...values,
    })
    .returning();
  return file!;
}

export async function seedMovie(
  t: TestContext,
  lib: LibraryRow,
  values: Partial<TitleInsert> = {},
  files: FileInsert[] = [{}],
) {
  const name = values.title ?? `Movie ${next()}`;
  const [title] = await t.db
    .insert(titles)
    .values({ libraryId: lib.id, type: 'movie', title: name, sortTitle: name, metadataStatus: 'matched', ...values })
    .returning();
  const fileRows = [];
  for (const f of files) fileRows.push(await seedFile(t, lib, { titleId: title!.id, ...f }));
  return { title: title!, files: fileRows };
}

/**
 * A show with `seasons[i]` episodes in season i+1. Episodes listed in `withoutFile` (e.g. "1x3") get no media file.
 */
export async function seedShow(
  t: TestContext,
  lib: LibraryRow,
  values: Partial<TitleInsert> = {},
  opts: { seasons?: number[]; withoutFile?: string[]; durationMs?: number | null } = {},
) {
  const name = values.title ?? `Show ${next()}`;
  const [title] = await t.db
    .insert(titles)
    .values({ libraryId: lib.id, type: 'show', title: name, sortTitle: name, metadataStatus: 'matched', ...values })
    .returning();
  const eps: Array<typeof episodes.$inferSelect> = [];
  const files: Array<typeof mediaFiles.$inferSelect> = [];
  for (const [i, count] of (opts.seasons ?? [2]).entries()) {
    const seasonNumber = i + 1;
    const [season] = await t.db
      .insert(seasons)
      .values({ titleId: title!.id, seasonNumber, name: `Season ${seasonNumber}` })
      .returning();
    for (let e = 1; e <= count; e++) {
      const [ep] = await t.db
        .insert(episodes)
        .values({ titleId: title!.id, seasonId: season!.id, seasonNumber, episodeNumber: e, name: `Episode ${e}`, runtimeMinutes: 10 })
        .returning();
      eps.push(ep!);
      if (!opts.withoutFile?.includes(`${seasonNumber}x${e}`)) {
        files.push(
          await seedFile(t, lib, {
            titleId: title!.id,
            episodeId: ep!.id,
            durationMs: opts.durationMs === undefined ? 600_000 : opts.durationMs,
          }),
        );
      }
    }
  }
  return { title: title!, episodes: eps, files };
}

export async function seedHistory(
  t: TestContext,
  profileId: string,
  titleId: string,
  opts: { episodeId?: string | null; hoursAgo?: number; watchedMs?: number } = {},
) {
  const [row] = await t.db
    .insert(watchHistory)
    .values({
      profileId,
      titleId,
      episodeId: opts.episodeId ?? null,
      watchedMs: opts.watchedMs ?? 600_000,
      watchedAt: new Date(Date.now() - (opts.hoursAgo ?? 1) * 3_600_000),
    })
    .returning();
  return row!;
}

/** An active (fresh heartbeat) playback session for `user`. */
export async function seedPlayback(
  t: TestContext,
  user: TestUser,
  file: { id: string; titleId: string | null; episodeId: string | null },
  values: Partial<typeof playbackSessions.$inferInsert> = {},
) {
  const [row] = await t.db
    .insert(playbackSessions)
    .values({
      userId: user.user.id,
      profileId: user.profileId,
      deviceId: user.deviceId,
      mediaFileId: file.id,
      titleId: file.titleId!,
      episodeId: file.episodeId,
      method: 'direct_play',
      quality: '1080p',
      state: 'playing',
      ...values,
    })
    .returning();
  return row!;
}

/** `t.app.inject` shortcut. */
export function requester(t: TestContext) {
  return (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, token?: string, payload?: unknown) =>
    t.app.inject({
      method,
      url: `/api/v1${url}`,
      ...(payload !== undefined ? { payload: payload as object } : {}),
      headers: token ? t.bearer(token) : {},
    });
}
