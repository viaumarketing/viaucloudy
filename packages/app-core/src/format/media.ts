import {
  MATURITY_LABELS,
  type MaturityLevel,
  type Platform,
  type Quality,
  type SubscriptionStatus,
  type TitleType,
} from '@vyntrix/contracts';

const yearOf = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const year = typeof value === 'number' ? value : Number.parseInt(String(value).slice(0, 4), 10);
  return Number.isFinite(year) && year > 0 ? year : null;
};

/** "2019", "2019-2023"; equal or missing end years collapse to one year. Accepts years or ISO dates. */
export function formatYearRange(
  start: number | string | null | undefined,
  end?: number | string | null,
  options: { separator?: string } = {},
): string {
  const from = yearOf(start);
  const to = yearOf(end);
  if (from === null) return to === null ? '' : String(to);
  return to === null || to === from ? String(from) : `${from}${options.separator ?? '-'}${to}`;
}

const ENDED_STATUSES = new Set(['ended', 'canceled', 'cancelled']);

/**
 * Years for a title card / details header: movies "2019"; shows "2019-2023" once ended (TMDB/TVDB status
 * "Ended" / "Canceled"), else the first year.
 */
export function formatTitleYears(title: {
  type: TitleType;
  year?: number | null;
  releaseDate?: string | null;
  endDate?: string | null;
  status?: string | null;
}): string {
  const start = title.year ?? title.releaseDate ?? null;
  if (title.type === 'movie' || !ENDED_STATUSES.has((title.status ?? '').toLowerCase()))
    return formatYearRange(start);
  return formatYearRange(start, title.endDate);
}

/** "S1:E3" — the same code the server uses in labels. */
export const formatEpisodeCode = (seasonNumber: number, episodeNumber: number): string =>
  `S${seasonNumber}:E${episodeNumber}`;

/** "S1:E3 · Pilot" */
export const formatEpisodeLabel = (
  seasonNumber: number,
  episodeNumber: number,
  name?: string | null,
): string =>
  name
    ? `${formatEpisodeCode(seasonNumber, episodeNumber)} · ${name}`
    : formatEpisodeCode(seasonNumber, episodeNumber);

/** "Season 2", or "Specials" for season 0. */
export const formatSeasonName = (seasonNumber: number): string =>
  seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}`;

const MATURITY_DESCRIPTIONS: Record<MaturityLevel, string> = {
  0: 'All ages',
  7: 'Older kids',
  13: 'Teens',
  16: 'Young adults',
  18: 'Adults',
};

/** Snaps any number to the bucket it belongs to (unknown levels count as adult). */
function maturityBucket(level: number): MaturityLevel {
  if (level <= 0) return 0;
  if (level <= 7) return 7;
  if (level <= 13) return 13;
  if (level <= 16) return 16;
  return 18;
}

/** Badge text: the title's certification when known ("PG-13"), else the bucket label ("13+", "All"). */
export function formatMaturity(level: number, contentRating?: string | null): string {
  const rating = contentRating?.trim();
  if (rating) return rating;
  return MATURITY_LABELS[maturityBucket(level)];
}

/** Profile settings copy: "Teens (13+)". */
export function formatMaturityLevel(level: number): string {
  const bucket = maturityBucket(level);
  return `${MATURITY_DESCRIPTIONS[bucket]} (${MATURITY_LABELS[bucket]})`;
}

const QUALITY_SHORT: Record<Quality, string> = {
  '480p': 'SD',
  '720p': 'HD',
  '1080p': 'Full HD',
  '2160p': '4K',
};
const QUALITY_LONG: Record<Quality, string> = {
  '480p': 'SD (480p)',
  '720p': 'HD (720p)',
  '1080p': 'Full HD (1080p)',
  '2160p': '4K Ultra HD (2160p)',
};

/** "Full HD" (short, badges) or "Full HD (1080p)" (long, plan comparison / quality menu). */
export function formatQuality(quality: Quality, style: 'short' | 'long' = 'short'): string {
  return (style === 'long' ? QUALITY_LONG : QUALITY_SHORT)[quality] ?? quality;
}

/** "1.4 GB", "820 MB", "512 B" — binary units (1 KB = 1024 B) as NAS file managers show them. */
export function formatFileSize(
  bytes: number | null | undefined,
  options: { decimals?: number } = {},
): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const decimals = options.decimals ?? (value >= 100 ? 0 : 1);
  return `${Number(value.toFixed(decimals))} ${units[unit]}`;
}

/** Vyntrix writes only `active` and `canceled`; the other statuses come from earlier versions that sold plans. */
const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'Free trial',
  active: 'Active',
  past_due: 'Payment overdue',
  canceled: 'Ended',
  incomplete: 'Payment incomplete',
  incomplete_expired: 'Expired',
  unpaid: 'Unpaid',
  paused: 'Paused',
};

export const formatSubscriptionStatus = (status: SubscriptionStatus): string =>
  STATUS_LABELS[status] ?? status;

const PLATFORM_LABELS: Record<Platform, string> = {
  web: 'Web browser',
  ios: 'iPhone',
  ipados: 'iPad',
  android: 'Android phone',
  android_tablet: 'Android tablet',
  android_tv: 'Android TV',
  fire_tv: 'Fire TV',
  apple_tv: 'Apple TV',
  tizen: 'Samsung TV',
  webos: 'LG TV',
};

/** "Apple TV", "Samsung TV" … for Manage devices. */
export const formatPlatform = (platform: Platform | (string & {})): string =>
  PLATFORM_LABELS[platform as Platform] ?? platform;

/**
 * Whether the viewer has watched an episode before — also while watching it again. Servers older than the
 * `watched` field only say whether the current viewing is finished (`completed`).
 */
export const isEpisodeWatched = (episode: { completed: boolean; watched?: boolean }): boolean =>
  episode.watched ?? episode.completed;
