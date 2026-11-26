import path from 'node:path';
import type { ParsedMediaInfo } from '@viaucloudy/contracts';
import {
  dateEpisodeNumber,
  detectResolution,
  detectSource,
  fileStem,
  hasAnyId,
  mergeIds,
  normalizeForCompare,
  parseEpisodeName,
  parseMovieName,
  parseSeasonFolder,
  parseShowName,
  splitPartSuffix,
  type MovieNameInfo,
  type ProviderIds,
} from './parser';
import { isInside } from './paths';
import { libraryRootFor } from './walker';

/**
 * Pure grouping step of the scanner: given every present video path of a library, decide which title (and
 * episode) each file belongs to. Titles are identified by a *group key* stored in `titles.folder_path`:
 *  - movies: the movie folder; loose files in a library root (or in a folder holding several different
 *    movies) use the file path (multi-part files share the path with the part token removed);
 *  - shows: the show folder (first folder below the library root). Loose episode files and release-style
 *    season-pack folders ("Show.S01.1080p.BluRay-GRP") are attached to the clean show folder with the same
 *    name when there is one, otherwise to a virtual "<root>/<Show (Year)>" key.
 */

export interface PlannedMovie {
  kind: 'movie';
  key: string;
  title: string;
  year: number | null;
  ids: ProviderIds;
  edition: string | null;
  part: number | null;
  resolution: string | null;
  source: string | null;
}

export interface PlannedEpisode {
  kind: 'episode';
  key: string;
  title: string;
  year: number | null;
  ids: ProviderIds;
  seasonNumber: number;
  /** Episode numbers as stored in `episodes.episode_number` (date-based: MMDD). */
  episodeNumbers: number[];
  episodeName: string | null;
  airDate: string | null;
  absoluteNumber: number | null;
  resolution: string | null;
  source: string | null;
}

export interface PlannedUnknown {
  kind: 'unknown';
  key: string | null;
  reason: 'no_title' | 'no_episode' | 'no_show' | 'outside_library';
  guess: string | null;
}

export type PlannedFile = PlannedMovie | PlannedEpisode | PlannedUnknown;

/** "Video_TS", "BDMV", "CD1", "Disc 2" … folders below a movie folder: the movie is their parent. */
const DISC_FOLDER = /^(?:video_ts|bdmv|stream|(?:cd|dis[ck]|dvd|part)[\s._-]*(\d{1,2}))$/i;

const identity = (title: string, year: number | null) => `${normalizeForCompare(title)}|${year ?? ''}`;

/** Plans a movie library. `files` should be sorted for stable results. */
export function planMovies(libraryPaths: string[], files: string[]): Map<string, PlannedFile> {
  const out = new Map<string, PlannedFile>();
  const byDir = new Map<string, Array<{ file: string; folderPart: number | null; root: string }>>();
  for (const file of files) {
    const root = libraryRootFor(file, libraryPaths);
    if (!root) {
      out.set(file, { kind: 'unknown', key: null, reason: 'outside_library', guess: null });
      continue;
    }
    let dir = path.dirname(file);
    let folderPart: number | null = null;
    while (dir !== root && isInside(dir, root)) {
      const m = DISC_FOLDER.exec(path.basename(dir));
      if (!m) break;
      if (m[1]) folderPart ??= Number(m[1]);
      dir = path.dirname(dir);
    }
    const list = byDir.get(dir) ?? [];
    list.push({ file, folderPart, root });
    byDir.set(dir, list);
  }

  for (const [dir, entries] of byDir) {
    const parsed = entries.map((e) => {
      const info = parseMovieName(fileStem(path.basename(e.file)));
      return { ...e, info, part: info.part ?? e.folderPart };
    });
    const isRoot = dir === entries[0]!.root;
    const folderName = path.basename(dir);
    const folder = isRoot ? null : parseMovieName(folderName);

    if (folder && isSingleMovieFolder(folder, folderName, parsed)) {
      const first = parsed.find((p) => p.info.year !== null) ?? parsed[0]!;
      const useFolder = folder.title !== '' && (folder.year !== null || hasAnyId(folder.ids) || first.info.year === null);
      const title = useFolder ? folder.title : first.info.title || folder.title;
      const year = useFolder ? (folder.year ?? first.info.year) : first.info.year;
      const ids = mergeIds(folder.ids, ...parsed.map((p) => p.info.ids));
      for (const p of parsed) {
        out.set(
          p.file,
          title
            ? movie(dir, title, year, ids, p.info, p.part, folder)
            : { kind: 'unknown', key: dir, reason: 'no_title', guess: null },
        );
      }
      continue;
    }

    // Library root, or a folder holding several different movies: every file is its own movie.
    for (const p of parsed) {
      if (!p.info.title) {
        out.set(p.file, { kind: 'unknown', key: p.file, reason: 'no_title', guess: null });
        continue;
      }
      let key = p.file;
      if (p.info.part !== null) {
        const name = path.basename(p.file);
        const ext = name.slice(fileStem(name).length);
        key = path.join(dir, splitPartSuffix(fileStem(name)).rest.trim() + ext);
      }
      out.set(p.file, movie(key, p.info.title, p.info.year, p.info.ids, p.info, p.part, null));
    }
  }
  return out;
}

function movie(
  key: string,
  title: string,
  year: number | null,
  ids: ProviderIds,
  info: MovieNameInfo,
  part: number | null,
  folder: MovieNameInfo | null,
): PlannedMovie {
  return {
    kind: 'movie',
    key,
    title,
    year,
    ids,
    edition: info.edition ?? folder?.edition ?? null,
    part,
    resolution: info.resolution ?? folder?.resolution ?? null,
    source: info.source ?? folder?.source ?? null,
  };
}

/** All files describe the folder's movie (versions, editions, parts), not several different movies. */
function isSingleMovieFolder(
  folder: MovieNameInfo,
  folderName: string,
  files: Array<{ file: string; info: MovieNameInfo }>,
): boolean {
  if (files.length === 1) return true;
  const ids = new Set(files.filter((f) => f.info.title).map((f) => identity(f.info.title, f.info.year)));
  if (ids.size <= 1) return true;
  if (!folder.title) return false;
  const folderId = identity(folder.title, folder.year);
  const folderTitle = normalizeForCompare(folder.title);
  const folderPrefix = normalizeForCompare(folderName);
  return files.every((f) => {
    if (!f.info.title) return true;
    if (identity(f.info.title, f.info.year) === folderId) return true;
    if (normalizeForCompare(f.info.title) === folderTitle && (f.info.year === null || folder.year === null || f.info.year === folder.year)) {
      return true;
    }
    // Jellyfin rule: a file whose name starts with the folder name belongs to it ("Movie (2010) - 4K.mkv").
    return folderPrefix.length > 0 && normalizeForCompare(fileStem(path.basename(f.file))).startsWith(folderPrefix);
  });
}

interface ShowFolderRef {
  key: string;
  title: string;
  year: number | null;
}

/** Plans a show library. `files` should be sorted for stable results. */
export function planShows(libraryPaths: string[], files: string[]): Map<string, PlannedFile> {
  const out = new Map<string, PlannedFile>();
  // Pass 1: clean show folders (by normalised title) so loose/release files can join them.
  const cleanFolders = new Map<string, ShowFolderRef[]>();
  const virtualKeys = new Map<string, ShowFolderRef>();
  const firstPass = files.map((file) => {
    const root = libraryRootFor(file, libraryPaths);
    const rel = root ? path.relative(root, file).split(path.sep) : [];
    const folderInfo = rel.length > 1 ? parseShowName(rel[0]!) : null;
    if (root && folderInfo && !folderInfo.isReleaseName && folderInfo.title) {
      const key = path.join(root, rel[0]!);
      const norm = `${root}\0${normalizeForCompare(folderInfo.title)}`;
      const list = cleanFolders.get(norm) ?? [];
      if (!list.some((f) => f.key === key)) list.push({ key, title: folderInfo.title, year: folderInfo.year });
      cleanFolders.set(norm, list);
    }
    return { file, root, rel, folderInfo };
  });

  const resolveShow = (root: string, title: string, year: number | null): ShowFolderRef => {
    const norm = `${root}\0${normalizeForCompare(title)}`;
    const candidates = cleanFolders.get(norm) ?? [];
    const match =
      candidates.find((c) => c.year === year) ?? candidates.find((c) => c.year === null || year === null) ?? null;
    if (match) return match;
    const vKey = `${norm}|${year ?? ''}`;
    let v = virtualKeys.get(vKey);
    if (!v) {
      v = { key: path.join(root, year ? `${title} (${year})` : title), title, year };
      virtualKeys.set(vKey, v);
    }
    return v;
  };

  for (const { file, root, rel, folderInfo } of firstPass) {
    if (!root) {
      out.set(file, { kind: 'unknown', key: null, reason: 'outside_library', guess: null });
      continue;
    }
    const name = rel[rel.length - 1]!;
    const ep = parseEpisodeName(fileStem(name));
    let show: ShowFolderRef | null = null;
    let folderSeason: number | null = null;
    if (rel.length === 1) {
      if (ep?.showTitle) show = resolveShow(root, ep.showTitle, ep.showYear);
    } else {
      const info = folderInfo!;
      const title = info.title || ep?.showTitle || '';
      if (title) {
        show = info.isReleaseName || !info.title
          ? resolveShow(root, title, info.year ?? ep?.showYear ?? null)
          : { key: path.join(root, rel[0]!), title: info.title, year: info.year };
      }
      // Season folder hints, deepest first; a season-pack show folder ("Show.S02.1080p") counts too.
      for (let i = rel.length - 2; i >= 1 && folderSeason === null; i--) folderSeason = parseSeasonFolder(rel[i]!);
      if (folderSeason === null && info.isReleaseName) folderSeason = parseSeasonFolder(rel[0]!);
    }
    if (!show) {
      out.set(file, { kind: 'unknown', key: null, reason: ep ? 'no_show' : 'no_episode', guess: ep?.showTitle ?? null });
      continue;
    }
    if (!ep || (ep.episodeNumbers.length === 0 && !ep.airDate)) {
      out.set(file, { kind: 'unknown', key: show.key, reason: 'no_episode', guess: show.title });
      continue;
    }
    const seasonNumber = ep.seasonNumber ?? folderSeason ?? 1;
    const episodeNumbers = ep.airDate ? [dateEpisodeNumber(ep.airDate)] : ep.episodeNumbers;
    out.set(file, {
      kind: 'episode',
      key: show.key,
      title: show.title,
      year: show.year,
      ids: mergeIds(rel.length > 1 ? folderInfo!.ids : ep.ids, ep.ids),
      seasonNumber,
      episodeNumbers,
      episodeName: ep.episodeName,
      airDate: ep.airDate,
      // Absolute (anime-style) numbering only when neither the name nor a folder gave a season.
      absoluteNumber: ep.absoluteNumber !== null && ep.seasonNumber === null && folderSeason === null ? ep.absoluteNumber : null,
      resolution: detectResolution(name),
      source: detectSource(name),
    });
  }
  return out;
}

/** What gets stored in `media_files.parsed_info`. */
export function toParsedInfo(plan: PlannedFile): ParsedMediaInfo {
  switch (plan.kind) {
    case 'movie':
      return {
        kind: 'movie',
        groupKey: plan.key,
        title: plan.title,
        year: plan.year,
        edition: plan.edition,
        part: plan.part,
        tmdbId: plan.ids.tmdbId,
        tvdbId: plan.ids.tvdbId,
        imdbId: plan.ids.imdbId,
        resolution: plan.resolution,
        source: plan.source,
      };
    case 'episode':
      return {
        kind: 'episode',
        groupKey: plan.key,
        showTitle: plan.title,
        year: plan.year,
        seasonNumber: plan.seasonNumber,
        episodeNumbers: plan.episodeNumbers,
        episodeName: plan.episodeName,
        airDate: plan.airDate,
        absoluteNumber: plan.absoluteNumber,
        tmdbId: plan.ids.tmdbId,
        tvdbId: plan.ids.tvdbId,
        imdbId: plan.ids.imdbId,
        resolution: plan.resolution,
        source: plan.source,
      };
    default:
      return { kind: 'unknown', groupKey: plan.key, title: plan.guess, reason: plan.reason };
  }
}
