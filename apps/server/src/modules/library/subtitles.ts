import path from 'node:path';
import { fileExt, fileStem, parseEpisodeName, parseSubtitleTokens, sidecarTokens, type SubtitleTags } from './parser';

/** Folder names that hold subtitles for the videos next to them. */
const SUBS_FOLDER = /^(?:subs|subtitles|subtitle|sub)$/i;

export interface SidecarMatch {
  /** File name of the video (in `dir`). */
  videoName: string;
  /** Absolute path of the subtitle file. */
  path: string;
  format: string;
  tags: SubtitleTags;
}

/** Index of "Subs" folders: parent dir → files, and (RARBG layout) parent dir → per-video subfolders. */
export interface SubsFolderIndex {
  flat: Map<string, Array<{ dir: string; files: string[] }>>;
  perVideo: Map<string, Map<string, { dir: string; files: string[] }>>;
}

/** Builds the Subs-folder index once per scan (avoids scanning every subtitle dir for every video dir). */
export function indexSubsFolders(subtitlesByDir: Map<string, string[]>): SubsFolderIndex {
  const index: SubsFolderIndex = { flat: new Map(), perVideo: new Map() };
  for (const [dir, files] of subtitlesByDir) {
    const parent = path.dirname(dir);
    if (SUBS_FOLDER.test(path.basename(dir))) {
      const list = index.flat.get(parent) ?? [];
      list.push({ dir, files });
      index.flat.set(parent, list);
    } else if (SUBS_FOLDER.test(path.basename(parent))) {
      // Subs/<Video Name>/2_English.srt
      const videoDir = path.dirname(parent);
      const map = index.perVideo.get(videoDir) ?? new Map();
      map.set(path.basename(dir), { dir, files });
      index.perVideo.set(videoDir, map);
    }
  }
  return index;
}

/** Episode markers that identify one specific episode unambiguously (SxxEyy, NxNN, air date). */
const STRICT_EPISODE_PATTERNS = new Set(['sxxeyy', 'nxnn', 'date']);

/**
 * False when a subtitle name clearly belongs to another episode than the video — e.g. `Show - S01E02.en.srt`
 * in a season folder that (so far) only holds `Show - S01E01.mkv`. Names without a strict episode marker
 * (`English.srt`, `Movie.2010.1080p.en.srt`) are compatible with any video.
 */
function sameEpisodeOrUnmarked(subtitleStem: string, videoStem: string): boolean {
  const sub = parseEpisodeName(subtitleStem);
  if (!sub || !STRICT_EPISODE_PATTERNS.has(sub.pattern)) return true;
  const video = parseEpisodeName(videoStem);
  if (!video) return false;
  if (sub.airDate || video.airDate) return sub.airDate === video.airDate;
  if (sub.seasonNumber !== null && video.seasonNumber !== null && sub.seasonNumber !== video.seasonNumber) return false;
  return sub.episodeNumbers[0] === video.episodeNumbers[0];
}

/**
 * Pairs subtitle files with the videos of one folder:
 *  - `Movie.en.srt`, `Movie.eng.forced.srt`, `Movie.English.SDH.srt`, `Movie.srt` next to `Movie.mkv`
 *    (longest matching video name wins, so `Show S01E01.en.srt` never attaches to `Show S01E10`);
 *  - when the folder holds a single video: `English.srt` / `en.forced.srt` and every file in `Subs/` — unless
 *    the subtitle's name carries another episode's marker (`S01E02` next to the only video `S01E01`);
 *  - `Subs/<video name>/2_English.srt` (RARBG layout).
 */
export function matchSidecarSubtitles(
  dir: string,
  videoNames: string[],
  subtitlesByDir: Map<string, string[]>,
  subsIndex: SubsFolderIndex,
): SidecarMatch[] {
  if (videoNames.length === 0) return [];
  const out: SidecarMatch[] = [];
  const videos = videoNames.map((name) => ({ name, stem: fileStem(name) })).sort((a, b) => b.stem.length - a.stem.length);
  const single = videos.length === 1 ? videos[0]! : null;
  const add = (videoName: string, subDir: string, file: string, tokens: string[]) =>
    out.push({ videoName, path: path.join(subDir, file), format: fileExt(file), tags: parseSubtitleTokens(tokens) });

  const byPrefix = (subDir: string, file: string): boolean => {
    for (const v of videos) {
      const tokens = sidecarTokens(file, v.stem);
      if (tokens) {
        add(v.name, subDir, file, tokens);
        return true;
      }
    }
    return false;
  };

  for (const file of subtitlesByDir.get(dir) ?? []) {
    if (byPrefix(dir, file)) continue;
    if (single && sameEpisodeOrUnmarked(fileStem(file), single.stem)) {
      const tokens = fileStem(file).split('.');
      if (parseSubtitleTokens(tokens).language) add(single.name, dir, file, tokens);
    }
  }

  for (const { dir: subDir, files } of subsIndex.flat.get(dir) ?? []) {
    for (const file of files) {
      if (byPrefix(subDir, file)) continue;
      if (single && sameEpisodeOrUnmarked(fileStem(file), single.stem)) add(single.name, subDir, file, fileStem(file).split('.'));
    }
  }

  const perVideo = subsIndex.perVideo.get(dir);
  if (perVideo) {
    for (const v of videos) {
      const entry = perVideo.get(v.stem);
      if (!entry) continue;
      for (const file of entry.files) add(v.name, entry.dir, file, fileStem(file).split('.'));
    }
  }
  return out;
}
