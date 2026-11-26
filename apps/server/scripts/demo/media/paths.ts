import path from 'node:path';
import type { DemoMovie, DemoShow, MediaSpec } from '../catalog/types';

/**
 * File layout of the demo media, following docs/MEDIA_NAMING.md so the real scanner picks everything up:
 *
 *   <mediaDir>/movies/Lanternfall (2021)/Lanternfall (2021).mp4  (+ Lanternfall (2021).en.srt)
 *   <mediaDir>/shows/Puddle & Pip (2023)/Season 01/Puddle & Pip - S01E02 - The Snail Parade.mp4
 */

export interface LibraryDirs {
  movies: string;
  shows: string;
}

export const libraryDirs = (mediaDir: string): LibraryDirs => ({
  movies: path.join(mediaDir, 'movies'),
  shows: path.join(mediaDir, 'shows'),
});

/** Make a title safe as a file/folder name on every OS (no reserved characters, straight apostrophes). */
export function safeName(value: string): string {
  return value
    .replace(/[’‘]/g, "'")
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const pad = (n: number) => String(n).padStart(2, '0');

export const episodeCode = (season: number, episode: number) => `S${pad(season)}E${pad(episode)}`;

/** Folder of a movie: `Title (Year)` — also the `titles.folder_path` key the scanner stores. */
export const movieFolder = (mediaDir: string, movie: Pick<DemoMovie, 'title' | 'year'>): string =>
  path.join(libraryDirs(mediaDir).movies, `${safeName(movie.title)} (${movie.year})`);

export const movieFile = (mediaDir: string, movie: Pick<DemoMovie, 'title' | 'year' | 'media'>): string =>
  path.join(movieFolder(mediaDir, movie), `${safeName(movie.title)} (${movie.year}).${movie.media.container}`);

/** Folder of a show: `Show (Year)` directly in the library root (the scanner's title key). */
export const showFolder = (mediaDir: string, show: Pick<DemoShow, 'title' | 'year'>): string =>
  path.join(libraryDirs(mediaDir).shows, `${safeName(show.title)} (${show.year})`);

export function episodeFile(
  mediaDir: string,
  show: Pick<DemoShow, 'title' | 'year' | 'media'>,
  season: number,
  episode: number,
  name: string,
): string {
  const file = `${safeName(show.title)} - ${episodeCode(season, episode)} - ${safeName(name)}.${show.media.container}`;
  return path.join(showFolder(mediaDir, show), `Season ${pad(season)}`, file);
}

/** Sidecar subtitle path for a video: `<video stem>.<tag>[.forced][.sdh].srt`. */
export function sidecarFile(video: string, sub: NonNullable<MediaSpec['sidecarSubtitles']>[number]): string {
  const stem = video.slice(0, -path.extname(video).length);
  return `${stem}.${sub.tag}${sub.forced ? '.forced' : ''}${sub.sdh ? '.sdh' : ''}.srt`;
}
