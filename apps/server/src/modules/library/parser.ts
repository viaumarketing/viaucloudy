import { detectLanguage } from './languages';

/**
 * Pure filename / folder-name parsing for the library scanner. No I/O here — see docs/MEDIA_NAMING.md for the
 * conventions (Plex/Jellyfin compatible) and parser.test.ts for the supported real-world variants.
 */

export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  'mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'ts', 'm2ts', 'mts', 'webm', 'mpg', 'mpeg', 'flv', 'ogv', '3gp', 'vob', 'divx',
]);
export const SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set(['srt', 'ass', 'ssa', 'vtt']);

/** Lower-case extension without the dot ('' when none). */
export function fileExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** File name without its extension. */
export function fileStem(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

export const isVideoFile = (name: string): boolean => VIDEO_EXTENSIONS.has(fileExt(name));
export const isSubtitleFile = (name: string): boolean => SUBTITLE_EXTENSIONS.has(fileExt(name));

// ---------------------------------------------------------------------------------------------------------
// Ignore rules
// ---------------------------------------------------------------------------------------------------------

/** NAS / OS housekeeping folders (Synology, QNAP, Windows, Linux, Plex). */
const SYSTEM_DIRS = new Set([
  '@eadir', '#recycle', '#snapshot', '@recycle', '@recently-snapshot', '@sharebin', '@__thumb', '.@__thumb',
  '$recycle.bin', 'system volume information', 'lost+found', 'plex versions',
]);

/** Extras / bonus-material folders (compared after collapsing `._-` to spaces). */
const EXTRAS_DIRS = new Set([
  'sample', 'samples', 'extra', 'extras', 'featurette', 'featurettes', 'behind the scenes', 'behindthescenes',
  'deleted scenes', 'deletedscenes', 'interview', 'interviews', 'trailer', 'trailers', 'bonus', 'bonus features',
  'special features', 'making of',
]);

/** True for folders the scanner never descends into (hidden, NAS system folders, extras). */
export function isIgnoredDirName(name: string): boolean {
  if (name.startsWith('.')) return true;
  const lower = name.trim().toLowerCase();
  if (SYSTEM_DIRS.has(lower)) return true;
  return EXTRAS_DIRS.has(lower.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim());
}

/** `Movie-sample.mkv`, `Movie.sample.mkv`, `sample-movie.mkv`, `Movie-trailer.mp4` and Plex extras suffixes. */
const EXTRA_FILE_SUFFIX = /(?:[-._ ](?:sample|trailer)|-(?:behindthescenes|deleted|deletedscene|featurette|interview|scene|short))$/i;

/** True for files that are never library content (hidden files, samples, trailers, OS junk). */
export function isIgnoredFileName(name: string): boolean {
  if (name.startsWith('.')) return true; // hidden files, .DS_Store, AppleDouble "._x.mkv"
  const lower = name.toLowerCase();
  if (lower === 'thumbs.db' || lower === 'desktop.ini') return true;
  const stem = fileStem(name);
  if (/^(?:sample|trailer)$/i.test(stem) || /^sample[-._]/i.test(stem)) return true;
  return EXTRA_FILE_SUFFIX.test(stem);
}

// ---------------------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------------------

export interface ProviderIds {
  tmdbId: number | null;
  tvdbId: number | null;
  imdbId: string | null;
}

export const emptyIds = (): ProviderIds => ({ tmdbId: null, tvdbId: null, imdbId: null });

export const hasAnyId = (ids: ProviderIds): boolean => ids.tmdbId !== null || ids.tvdbId !== null || ids.imdbId !== null;

/** Field-wise merge: the first non-null value wins. */
export function mergeIds(...all: ProviderIds[]): ProviderIds {
  const out = emptyIds();
  for (const ids of all) {
    out.tmdbId ??= ids.tmdbId;
    out.tvdbId ??= ids.tvdbId;
    out.imdbId ??= ids.imdbId;
  }
  return out;
}

const ID_TAG = /[[{(]\s*(tmdb|tmdbid|themoviedb|tvdb|tvdbid|thetvdb|imdb|imdbid)\s*[-=:]\s*(tt\d{5,10}|\d{1,10})\s*[\]})]/gi;
const BARE_IMDB = /[[{(]\s*(tt\d{7,10})\s*[\]})]/gi;
const MAX_INT = 2_147_483_647;

/** Extracts `{tmdb-123}`, `[tmdbid-123]`, `{imdb-tt123}`, `[imdbid-tt123]`, `{tvdb-123}`, `[tt1234567]`. */
export function extractProviderIds(input: string): { ids: ProviderIds; rest: string } {
  const ids = emptyIds();
  let rest = input.replace(ID_TAG, (whole, rawKind: string, value: string) => {
    const kind = rawKind.toLowerCase();
    if (kind.startsWith('imdb')) {
      const v = /^tt/i.test(value) ? value.toLowerCase() : `tt${value}`;
      ids.imdbId ??= v;
      return ' ';
    }
    if (/^tt/i.test(value)) return whole; // tmdb/tvdb ids are numeric
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_INT) return ' ';
    if (kind.includes('tmdb') || kind === 'themoviedb') ids.tmdbId ??= n;
    else ids.tvdbId ??= n;
    return ' ';
  });
  rest = rest.replace(BARE_IMDB, (_w, value: string) => {
    ids.imdbId ??= value.toLowerCase();
    return ' ';
  });
  return { ids, rest };
}

/**
 * Release/quality markers that never belong to a title. Only *strong* markers are used to cut titles that
 * have no year (weak ones such as "web", "proper" or "limited" can be real title words).
 */
const STRONG_QUALITY =
  /(?:^|[\s._\-[(])(2160p|1080[pi]|720p|576[pi]|480[pi]|360p|4k|uhd|blu[\s._-]?ray|bdrip|brrip|bdremux|remux|web[\s._-]?dl|webrip|hdtv|pdtv|dvdrip|dvdscr|hdrip|hddvd|tvrip|x26[45]|h[\s._]?26[45]|hevc|xvid|divx|10bit|hdr10\+?|dts[\s._-]?hd|truehd)(?=$|[\s._\-\])])/i;

function firstStrongQualityIndex(s: string, minIndex = 1): number {
  const re = new RegExp(STRONG_QUALITY.source, 'gi');
  for (let m = re.exec(s); m; m = re.exec(s)) {
    // The match may include the leading separator; the marker itself starts at m.index + (sep ? 1 : 0).
    if (m.index >= minIndex) return m.index;
  }
  return -1;
}

/** "1080p"/"2160p"/... from release names. */
export function detectResolution(s: string): string | null {
  const m = /(?:^|[^a-z0-9])(2160|1080|720|576|480)[pi](?![a-z0-9])/i.exec(s);
  if (m) return `${m[1]}p`;
  if (/(?:^|[^a-z0-9])(?:4k|uhd)(?![a-z0-9])/i.test(s)) return '2160p';
  return null;
}

/** Normalised source label: Remux, BluRay, WEB-DL, WEBRip, HDTV, DVD. */
export function detectSource(s: string): string | null {
  if (/(?:^|[^a-z0-9])(?:bd)?remux(?![a-z0-9])/i.test(s)) return 'Remux';
  if (/(?:^|[^a-z0-9])(?:blu[\s._-]?ray|bdrip|brrip|bd25|bd50)(?![a-z0-9])/i.test(s)) return 'BluRay';
  if (/(?:^|[^a-z0-9])web[\s._-]?dl(?![a-z0-9])/i.test(s)) return 'WEB-DL';
  if (/(?:^|[^a-z0-9])webrip(?![a-z0-9])/i.test(s)) return 'WEBRip';
  if (/(?:^|[^a-z0-9])(?:hdtv|pdtv)(?![a-z0-9])/i.test(s)) return 'HDTV';
  if (/(?:^|[^a-z0-9])(?:dvdrip|dvd(?:5|9|r)?)(?![a-z0-9])/i.test(s)) return 'DVD';
  return null;
}

/**
 * Turns a raw title fragment into display text: scene dots/underscores become spaces (keeping acronyms such as
 * "S.W.A.T."), whitespace collapsed, dangling separators and empty brackets removed.
 */
export function cleanTitle(raw: string): string {
  let s = raw.replace(/_/g, ' ');
  if (!/\s/.test(s.trim()) && s.includes('.')) {
    // Scene style: dots separate words. Re-join runs of single letters as acronyms (S.W.A.T., U.S.).
    const out: string[] = [];
    let acronym: string[] = [];
    const flush = () => {
      if (acronym.length >= 2) out.push(`${acronym.join('.')}.`);
      else if (acronym.length === 1) out.push(acronym[0]!);
      acronym = [];
    };
    for (const part of s.split('.')) {
      if (/^[\p{L}\d]$/u.test(part) && /\p{L}/u.test(part)) acronym.push(part);
      else {
        flush();
        if (part) out.push(part);
      }
    }
    flush();
    s = out.join(' ');
  }
  s = s
    .replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,.;]+/u, '')
    .replace(/[\s\-–—:,;]+$/u, '');
  // A trailing dot is a separator unless it closes an abbreviation/acronym ("Mr.", "Jr.", "S.W.A.T.").
  if (/(?:^|\s)[\p{L}\p{N}']{3,}\.$/u.test(s)) s = s.slice(0, -1);
  return s.trim();
}

/** Sort key: lower-case, accents stripped, leading English article removed ("The Matrix" → "matrix"). */
export function sortTitle(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim();
  const stripped = base.replace(/^(?:the|a|an)\s+/, '');
  return stripped || base;
}

/** Identity used to decide whether files/folders describe the same title. */
export function normalizeForCompare(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

// ---------------------------------------------------------------------------------------------------------
// Editions
// ---------------------------------------------------------------------------------------------------------

const EDITION_TAG = /\{\s*edition\s*[-=:]\s*([^}]+?)\s*\}/i;

const EDITION_PATTERNS: RegExp[] = [
  /\b(?:extended[\s._-]+)?director'?s[\s._-]+cut\b/i,
  /\b\d{1,3}(?:st|nd|rd|th)[\s._-]+anniversary(?:[\s._-]+(?:edition|cut))?\b/i,
  /\b(?:extended|theatrical|ultimate|special|collector'?s|anniversary|definitive|deluxe|final|international|uncut|unrated|remastered|restored|imax|rogue|black[\s._-]+and[\s._-]+chrome|limited)[\s._-]+(?:cut|edition|version)\b/i,
  /\bcriterion(?:[\s._-]+collection)?\b/i,
  /\bopen[\s._-]+matte\b/i,
  /\b(?:extended|unrated|uncut|theatrical|remastered|restored|imax|redux)\b/i,
];

function prettifyEdition(raw: string): string {
  return raw
    .replace(/[._]+/g, ' ')
    .replace(/\s*-\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      const lw = w.toLowerCase();
      if (lw === 'directors' || lw === "director's") return "Director's";
      if (lw === 'collectors' || lw === "collector's") return "Collector's";
      if (lw === 'imax') return 'IMAX';
      if (lw === 'and') return 'and';
      return lw.charAt(0).toUpperCase() + lw.slice(1);
    })
    .join(' ');
}

/** Finds an edition phrase ("Director's Cut", "Extended Edition", "IMAX" ...) in a name fragment. */
export function findEdition(fragment: string): { edition: string; index: number; length: number } | null {
  for (const re of EDITION_PATTERNS) {
    const m = re.exec(fragment);
    if (m) return { edition: prettifyEdition(m[0]), index: m.index, length: m[0].length };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Years
// ---------------------------------------------------------------------------------------------------------

const MIN_YEAR = 1880;
const defaultMaxYear = () => new Date().getUTCFullYear() + 2;

/** The last "(YYYY)" / "[YYYY]" with a non-empty title before it. */
function lastBracketYear(s: string, maxYear: number): { index: number; length: number; year: number } | null {
  const re = /[([]\s*(\d{4})\s*[)\]]/g;
  let best: { index: number; length: number; year: number } | null = null;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const year = Number(m[1]);
    if (year < MIN_YEAR || year > maxYear) continue;
    if (!/[\p{L}\p{N}]/u.test(s.slice(0, m.index))) continue;
    best = { index: m.index, length: m[0].length, year };
  }
  return best;
}

/**
 * Scene style year: a standalone 4-digit token, not the first word (titles can be years: "1917", "2012"),
 * before any quality marker. The last candidate wins ("Blade.Runner.2049.2017.1080p" → 2017).
 */
function sceneYear(s: string, maxYear: number): { index: number; year: number } | null {
  const qualityAt = firstStrongQualityIndex(s, 0);
  const re = /(?<=^|[\s._\-[(])(\d{4})(?=$|[\s._\-\])])/g;
  let best: { index: number; year: number } | null = null;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const year = Number(m[1]);
    if (year < MIN_YEAR || year > maxYear) continue;
    if (qualityAt >= 0 && m.index > qualityAt) break;
    if (!/[\p{L}\p{N}]/u.test(s.slice(0, m.index))) continue;
    best = { index: m.index, year };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------
// Movies
// ---------------------------------------------------------------------------------------------------------

export interface MovieNameInfo {
  title: string;
  year: number | null;
  edition: string | null;
  /** Multi-part movies: `- part1`, `.cd2`, `- disc 1`. */
  part: number | null;
  ids: ProviderIds;
  resolution: string | null;
  source: string | null;
}

const PART_SUFFIX = /(^|[\s._-]+)(cd|dvd|dis[ck]|part|pt)([\s._-]*)(\d{1,2})$/i;
const LEADING_JUNK = /^\s*(?:\[[^\]]*\]\s*)+|^\s*www\.[^\s]+\.[a-z]{2,6}\s*[-–]\s*/i;

/**
 * Drops leading release-group / site tags ("[SubsPlease] Show", "www.site.org - Movie") — but only when a
 * title follows, so bracketed titles such as "[REC] (2007)" survive.
 */
function stripLeadingJunk(s: string): string {
  const m = LEADING_JUNK.exec(s);
  if (!m) return s;
  const rest = s.slice(m[0].length);
  return /^[^([{]*\p{L}/u.test(rest) ? rest : s;
}

/** Removes "[1080p]"-style tags from a title fragment unless that would leave nothing ("[REC]"). */
function stripBracketTags(s: string): string {
  const r = s.replace(/\[[^\]]*\]/g, ' ');
  return /[\p{L}\p{N}]/u.test(r) ? r : s;
}

/** Splits a multi-part suffix (`Movie (2010) - part1`) off a stem; ambiguous "Title Part 2" stays a title. */
export function splitPartSuffix(stem: string): { rest: string; part: number | null } {
  const m = PART_SUFFIX.exec(stem.trimEnd());
  if (!m) return { rest: stem, part: null };
  const before = stem.slice(0, m.index);
  if (!/[\p{L}\p{N}]/u.test(before)) return { rest: stem, part: null };
  const word = m[2]!.toLowerCase();
  const sepBefore = m[1] ?? '';
  const sepBetween = m[3] ?? '';
  const unambiguous = word === 'cd' || word === 'dvd' || word.startsWith('dis');
  const hasYearBefore = /(?:^|[\s._\-[(])(?:18|19|20)\d{2}(?:$|[\s._\-\])])/.test(before);
  const valid =
    unambiguous || hasYearBefore || sepBefore.includes('-') || (sepBetween === '' && /[._]/.test(sepBefore));
  if (!valid) return { rest: stem, part: null };
  const part = Number(m[4]);
  return part > 0 ? { rest: before, part } : { rest: stem, part: null };
}

/**
 * Parses a movie file stem or folder name:
 *   "Inception (2010) {tmdb-27205}", "Inception.2010.1080p.BluRay.x264-GROUP", "Blade Runner 2049 (2017)",
 *   "Aliens (1986) {edition-Special Edition}", "Kill Bill (2003) - part1".
 */
export function parseMovieName(input: string, opts: { maxYear?: number } = {}): MovieNameInfo {
  const maxYear = opts.maxYear ?? defaultMaxYear();
  const original = input.normalize('NFC');
  let s = original;
  const { ids, rest } = extractProviderIds(s);
  s = rest;

  let edition: string | null = null;
  const tag = EDITION_TAG.exec(s);
  if (tag) {
    edition = prettifyEditionTag(tag[1]!);
    s = s.replace(EDITION_TAG, ' ');
  }
  s = stripLeadingJunk(s);

  const split = splitPartSuffix(s);
  const part = split.part;
  s = split.rest;

  let year: number | null = null;
  let title = s;
  let tail = '';
  const bracket = lastBracketYear(s, maxYear);
  if (bracket) {
    year = bracket.year;
    title = s.slice(0, bracket.index);
    tail = s.slice(bracket.index + bracket.length);
  } else {
    const scene = sceneYear(s, maxYear);
    if (scene) {
      year = scene.year;
      title = s.slice(0, scene.index);
      tail = s.slice(scene.index + 4);
    } else {
      const q = firstStrongQualityIndex(s);
      if (q > 0) {
        title = s.slice(0, q);
        tail = s.slice(q);
      }
    }
  }

  if (!edition && tail) edition = findEdition(tail)?.edition ?? null;
  // Titles without a year can carry the edition as a suffix: "Movie - Director's Cut", "Aliens Special Edition".
  if (!edition && year === null) {
    const found = findEdition(title);
    if (found && found.index > 0) {
      const after = title.slice(found.index + found.length);
      const before = title.slice(0, found.index).replace(/[\s._\-–(]+$/u, '');
      const remainingWords = before.split(/[\s._]+/).filter((w) => w && !/^(?:the|a|an)$/i.test(w));
      if (remainingWords.length > 0 && !/[\p{L}\p{N}]/u.test(after.replace(/[)\]]/g, ''))) {
        edition = found.edition;
        title = before;
      }
    }
  }

  // Bracketed tags left inside the title part ("Movie [1080p]") never belong to it.
  title = stripBracketTags(title);
  return {
    title: cleanTitle(title),
    year,
    edition,
    part,
    ids,
    resolution: detectResolution(original),
    source: detectSource(original),
  };
}

function prettifyEditionTag(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------------------
// Shows / seasons / episodes
// ---------------------------------------------------------------------------------------------------------

export interface ShowNameInfo {
  title: string;
  year: number | null;
  ids: ProviderIds;
  /** True when the name looked like a release folder ("Show.S01.1080p.BluRay-GRP"), i.e. not a clean show folder. */
  isReleaseName: boolean;
}

const SHOW_RELEASE_MARKER =
  /(?:^|[\s._-])(?:s\d{1,4}(?:[\s._-]?e\d{1,4})?|season[\s._-]*\d{1,4}|series[\s._-]*\d{1,3}(?=$|[\s._-])|\d{1,2}x\d{2,3})(?=$|[\s._\-[(])/i;

/** Parses a show folder name: "Breaking Bad (2008) {tvdb-81189}", "Doctor.Who.2005.S01.1080p.BluRay-GRP". */
export function parseShowName(input: string, opts: { maxYear?: number } = {}): ShowNameInfo {
  const maxYear = opts.maxYear ?? defaultMaxYear();
  const { ids, rest } = extractProviderIds(input.normalize('NFC'));
  let s = stripLeadingJunk(rest);
  let isReleaseName = false;
  const cuts = [SHOW_RELEASE_MARKER.exec(s)?.index ?? -1, firstStrongQualityIndex(s)].filter((i) => i > 0);
  if (cuts.length) {
    s = s.slice(0, Math.min(...cuts));
    isReleaseName = true;
  }
  let year: number | null = null;
  const bracket = lastBracketYear(s, maxYear);
  if (bracket && !/[\p{L}\p{N}]/u.test(s.slice(bracket.index + bracket.length))) {
    year = bracket.year;
    s = s.slice(0, bracket.index);
  } else if (isReleaseName || /[._]/.test(s)) {
    // Scene style year as the last word of the title part: "Doctor.Who.2005"
    const m = /[\s._-](\d{4})[\s._-]*$/.exec(s);
    if (m && Number(m[1]) >= MIN_YEAR && Number(m[1]) <= maxYear && /[\p{L}\p{N}]/u.test(s.slice(0, m.index))) {
      year = Number(m[1]);
      s = s.slice(0, m.index);
    }
  }
  return { title: cleanTitle(stripBracketTags(s)), year, ids, isReleaseName };
}

const SEASON_WORDS =
  'season|series|saison|staffel|temporada|stagione|seizoen|sæson|saeson|säsong|sasong|sesong|kausi|sezon|sezona|seria';

/** Season number from a folder name: "Season 01", "Season 1 (2008)", "S01", "Specials" → 0, "Staffel 2". */
export function parseSeasonFolder(name: string): number | null {
  const n = name.trim();
  if (/^(?:specials?|season[\s._-]*specials?)$/i.test(n)) return 0;
  let m = new RegExp(`^(?:${SEASON_WORDS})[\\s._-]*(\\d{1,4})(?!\\d)`, 'iu').exec(n);
  if (m) return Number(m[1]);
  m = /^s(\d{1,4})$/i.exec(n);
  if (m) return Number(m[1]);
  // Release folders: "Show.Name.S01.1080p.BluRay-GRP" (a season pack — but not an episode "S01E01" folder)
  if (!/s\d{1,4}[\s._-]?e\d{1,4}/i.test(n)) {
    m = /(?:^|[\s._-])s(\d{1,3})(?=$|[\s._\-[(])/i.exec(n);
    if (m) return Number(m[1]);
    m = new RegExp(`(?:^|[\\s._-])(?:${SEASON_WORDS})[\\s._-]*(\\d{1,3})(?!\\d)`, 'iu').exec(n);
    if (m) return Number(m[1]);
  }
  return null;
}

export interface EpisodeNameInfo {
  /** Show name found before the episode marker (loose files), null when absent. */
  showTitle: string | null;
  showYear: number | null;
  /** From the file name (SxxEyy / NxNN / date year); null when only an episode number was found. */
  seasonNumber: number | null;
  /** Ascending; several for multi-episode files; empty for date-based episodes. */
  episodeNumbers: number[];
  episodeName: string | null;
  /** Date-based shows (daily/talk shows), YYYY-MM-DD. */
  airDate: string | null;
  /** Set when the number looks like an absolute (anime-style) number rather than a season episode. */
  absoluteNumber: number | null;
  ids: ProviderIds;
  /** Which pattern matched (debugging / admin UI). */
  pattern: 'sxxeyy' | 'nxnn' | 'date' | 'episode' | 'absolute' | 'leading';
}

const MAX_EPISODE_SPAN = 50;

/** Expands "E02E03" (list) and "E01-E03"/"E01-03" (range) continuation tokens after a first episode. */
function expandEpisodes(first: number, continuation: string): number[] {
  const out = [first];
  const re = /(-)?[\s._]?(?:-[\s._]?)?(?:e|x|\d{1,2}x)?(\d{1,4})/gi;
  let last = first;
  for (let m = re.exec(continuation); m; m = re.exec(continuation)) {
    const n = Number(m[2]);
    const isRange = continuation.slice(Math.max(0, m.index), m.index + m[0].length).includes('-');
    if (n <= last) continue;
    if (isRange && n - last <= MAX_EPISODE_SPAN) {
      for (let e = last + 1; e <= n; e++) out.push(e);
    } else if (n - last <= MAX_EPISODE_SPAN) out.push(n);
    last = n;
  }
  return out;
}

function validDate(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Episode title after the episode marker: separators trimmed, release tags cut. */
function episodeNameFrom(after: string): string | null {
  let s = after.replace(/^[\s._\-–—:]+/u, '');
  const q = firstStrongQualityIndex(s, 0);
  if (q >= 0) s = s.slice(0, q);
  s = s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:\d{3,4}[pi]|[^)]*(?:x26[45]|hevc|web|bluray|aac)[^)]*)\)/gi, ' ')
    .replace(/(?:^|[\s.])(?:proper|repack|internal|amzn|nf|dsnp|hmax|atvp)(?=$|[\s.])/gi, ' ');
  const cleaned = cleanTitle(s);
  return cleaned && /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : null;
}

function showFromPrefix(prefix: string, maxYear: number): { title: string | null; year: number | null; ids: ProviderIds } {
  const raw = stripLeadingJunk(prefix);
  if (!/[\p{L}\p{N}]/u.test(raw)) return { title: null, year: null, ids: extractProviderIds(prefix).ids };
  const info = parseShowName(raw, { maxYear });
  return { title: info.title || null, year: info.year, ids: info.ids };
}

/**
 * Parses an episode file stem. Supported: "Show - S01E02 - Name", "show.s01e02.720p", "S01E02E03", "S01E02-E03",
 * "1x02", "Season 1 Episode 2", "Show 2024-01-15", "Episode 2"/"E02", anime "[Grp] Show - 05 [1080p]", and
 * season-relative "02 - Name" (season from the folder). Returns null when no episode marker is found.
 */
export function parseEpisodeName(stem: string, opts: { maxYear?: number } = {}): EpisodeNameInfo | null {
  const maxYear = opts.maxYear ?? defaultMaxYear();
  const s = stem.normalize('NFC');
  const base = (pattern: EpisodeNameInfo['pattern'], prefix: string): Omit<EpisodeNameInfo, 'seasonNumber' | 'episodeNumbers' | 'episodeName' | 'airDate' | 'absoluteNumber'> => {
    const show = showFromPrefix(prefix, maxYear);
    return { showTitle: show.title, showYear: show.year, ids: mergeIds(show.ids, extractProviderIds(s).ids), pattern };
  };

  // S01E02, s01.e02, S01E02E03, S01E02-E03, S01E01-03
  let m = /(?:^|[^a-z0-9])s(\d{1,4})[\s._-]{0,2}e(\d{1,4})((?:[\s._]?-?[\s._]?e\d{1,4}|-\d{1,4}(?![\dp]))*)(?:v\d)?(?![a-z0-9])/i.exec(s);
  if (m) {
    const start = m.index + (/^[^a-z0-9]/i.test(m[0]) ? 1 : 0);
    return {
      ...base('sxxeyy', s.slice(0, start)),
      seasonNumber: Number(m[1]),
      episodeNumbers: expandEpisodes(Number(m[2]), m[3] ?? ''),
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: null,
      absoluteNumber: null,
    };
  }

  // "Season 1 Episode 2"
  m = /(?:^|[^a-z0-9])season[\s._-]*(\d{1,4})[\s._-]*(?:episode|ep)[\s._-]*(\d{1,4})(?![a-z0-9])/i.exec(s);
  if (m) {
    const start = m.index + (/^[^a-z0-9]/i.test(m[0]) ? 1 : 0);
    return {
      ...base('sxxeyy', s.slice(0, start)),
      seasonNumber: Number(m[1]),
      episodeNumbers: [Number(m[2])],
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: null,
      absoluteNumber: null,
    };
  }

  // 1x02, 1x02x03, 1x02-03, 1x02-1x03 (not resolutions like 1920x1080)
  m = /(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})((?:[x-]\d{2,3}(?![\dp])|-\d{1,2}x\d{2,3})*)(?![a-z0-9])/i.exec(s);
  if (m) {
    const start = m.index + (/^[^a-z0-9]/i.test(m[0]) ? 1 : 0);
    return {
      ...base('nxnn', s.slice(0, start)),
      seasonNumber: Number(m[1]),
      episodeNumbers: expandEpisodes(Number(m[2]), m[3] ?? ''),
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: null,
      absoluteNumber: null,
    };
  }

  // Date based: 2024-01-15 / 2024.01.15 / 15-01-2024
  m = /(?:^|[^0-9])((?:19|20)\d{2})[\s._-](\d{2})[\s._-](\d{2})(?![0-9])/.exec(s);
  let date: string | null = null;
  if (m) date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!date) {
    m = /(?:^|[^0-9])(\d{2})[\s._-](\d{2})[\s._-]((?:19|20)\d{2})(?![0-9])/.exec(s);
    if (m) date = validDate(Number(m[3]), Number(m[2]), Number(m[1]));
  }
  if (m && date) {
    const start = m.index + (/^[^0-9]/.test(m[0]) ? 1 : 0);
    return {
      ...base('date', s.slice(0, start)),
      seasonNumber: Number(date.slice(0, 4)),
      episodeNumbers: [],
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: date,
      absoluteNumber: null,
    };
  }

  // "Episode 2", "Ep 02", "E02" (season from the folder)
  m = /(?:^|[^a-z0-9])(?:episode|ep|e)[\s._-]?(\d{1,4})(?:v\d)?(?![a-z0-9])/i.exec(s);
  if (m) {
    const start = m.index + (/^[^a-z0-9]/i.test(m[0]) ? 1 : 0);
    return {
      ...base('episode', s.slice(0, start)),
      seasonNumber: null,
      episodeNumbers: [Number(m[1])],
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: null,
      absoluteNumber: null,
    };
  }

  // Anime / absolute: "[SubsPlease] Show Name - 1071 (1080p) [A1B2C3D4]"
  m = /\s[-–]\s(\d{1,4})(?:v\d)?(?=$|\s|[[(.])/.exec(s);
  if (m && !/^(?:19|20)\d{2}$/.test(m[1]!) && /[\p{L}]/u.test(s.slice(0, m.index))) {
    const n = Number(m[1]);
    return {
      ...base('absolute', s.slice(0, m.index)),
      seasonNumber: null,
      episodeNumbers: [n],
      episodeName: episodeNameFrom(s.slice(m.index + m[0].length)),
      airDate: null,
      absoluteNumber: n,
    };
  }

  // Season-relative leading number: "02 - Name", "02. Name", "02"
  m = /^(\d{1,4})(?:v\d)?(?:[\s._-]+|$)/.exec(s);
  if (m) {
    return {
      showTitle: null,
      showYear: null,
      ids: extractProviderIds(s).ids,
      pattern: 'leading',
      seasonNumber: null,
      episodeNumbers: [Number(m[1])],
      episodeName: episodeNameFrom(s.slice(m[0].length)),
      airDate: null,
      absoluteNumber: null,
    };
  }
  return null;
}

/** Date-based episodes are stored as season = year, episode = MMDD (unique per air date). */
export function dateEpisodeNumber(airDate: string): number {
  return Number(airDate.slice(5, 7)) * 100 + Number(airDate.slice(8, 10));
}

// ---------------------------------------------------------------------------------------------------------
// Sidecar subtitles
// ---------------------------------------------------------------------------------------------------------

export interface SubtitleTags {
  language: string | null;
  isForced: boolean;
  isHearingImpaired: boolean;
}

const HI_TOKENS = new Set(['sdh', 'cc', 'hi', 'hoh', 'hearing impaired', 'hearingimpaired']);

/**
 * Reads language + flags from the dot-separated tokens after the video name:
 *   ["en"], ["eng", "forced"], ["English", "SDH"], ["pt-BR"], ["spa", "cc"], ["2_English"] (Subs folders).
 */
export function parseSubtitleTokens(tokens: string[]): SubtitleTags {
  const out: SubtitleTags = { language: null, isForced: false, isHearingImpaired: false };
  for (const rawToken of tokens) {
    const token = rawToken.trim().replace(/^\d+[_\s-]+/, ''); // "2_English" (RARBG-style Subs folders)
    const lower = token.toLowerCase();
    if (!lower) continue;
    if (lower === 'forced' || lower === 'foreign') {
      out.isForced = true;
      continue;
    }
    if (HI_TOKENS.has(lower) || HI_TOKENS.has(lower.replace(/[_-]+/g, ' '))) {
      out.isHearingImpaired = true;
      continue;
    }
    if (lower === 'default' || lower === 'full') continue;
    if (out.language === null) {
      const lang = detectLanguage(token);
      if (lang) {
        out.language = lang;
        continue;
      }
      // "English SDH" / "English (Forced)" written as one token
      const words = lower.replace(/[()[\]]/g, ' ').split(/[\s_]+/).filter(Boolean);
      if (words.length > 1) {
        const sub = parseSubtitleTokens(words);
        if (sub.language) {
          out.language = sub.language;
          out.isForced ||= sub.isForced;
          out.isHearingImpaired ||= sub.isHearingImpaired;
        }
      }
    }
  }
  return out;
}

/** Splits a sidecar subtitle name that starts with `videoStem` into its tag tokens; null if it does not match. */
export function sidecarTokens(subtitleFileName: string, videoStem: string): string[] | null {
  const stem = fileStem(subtitleFileName);
  if (stem === videoStem) return [];
  if (!stem.startsWith(`${videoStem}.`)) return null;
  return stem.slice(videoStem.length + 1).split('.').filter(Boolean);
}
