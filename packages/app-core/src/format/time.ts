/** "1h 52m", "45m", "2h" — runtime in minutes (movies, episodes); at least "1m". Empty for unknown/zero. */
export function formatRuntime(minutes: number | null | undefined): string {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return '';
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Runtime from milliseconds ("1h 52m"); rounds to the nearest minute, at least "1m" for anything > 0. */
export const formatDurationMs = (ms: number | null | undefined): string =>
  !ms || ms <= 0 ? '' : formatRuntime(Math.max(1, Math.round(ms / 60_000)));

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Player clock: "4:05", "12:34", "1:02:09". `withHours` forces the h:mm:ss form (keep a timeline's labels the
 * same width when the duration is ≥ 1 h).
 */
export function formatPlaybackTime(ms: number, options: { withHours?: boolean } = {}): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0 || options.withHours) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${m}:${pad2(s)}`;
}

/** "-12:34" — time left, formatted like the duration (with hours when the duration has them). */
export function formatRemainingTime(positionMs: number, durationMs: number): string {
  const remaining = Math.max(0, durationMs - positionMs);
  return `-${formatPlaybackTime(remaining, { withHours: durationMs >= 3_600_000 })}`;
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

const toTime = (value: Date | string | number): number =>
  value instanceof Date ? value.getTime() : new Date(value).getTime();

/**
 * "3 minutes ago", "yesterday", "in 2 days", "just now" (< 1 minute). Uses Intl.RelativeTimeFormat where
 * the runtime has it (Hermes may not), else English.
 */
export function formatRelativeTime(
  value: Date | string | number,
  options: { now?: Date | number; locale?: string } = {},
): string {
  const time = toTime(value);
  if (!Number.isFinite(time)) return '';
  const now = options.now === undefined ? Date.now() : toTime(options.now);
  if (!Number.isFinite(now)) return '';
  const diff = time - now;
  const abs = Math.abs(diff);
  if (abs < 60_000) return 'just now';
  const [unit, size] = UNITS.find(([, ms]) => abs >= ms) ?? UNITS[UNITS.length - 1]!;
  const amount = Math.round(diff / size);
  if (typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function') {
    return new Intl.RelativeTimeFormat(options.locale ?? 'en', { numeric: 'auto' }).format(amount, unit);
  }
  const n = Math.abs(amount);
  const label = `${n} ${unit}${n === 1 ? '' : 's'}`;
  return amount < 0 ? `${label} ago` : `in ${label}`;
}

/** "Mar 4, 2026" (locale-aware); empty for invalid input. */
export function formatDate(
  value: Date | string | number,
  options: { locale?: string; format?: Intl.DateTimeFormatOptions } = {},
): string {
  const time = toTime(value);
  if (!Number.isFinite(time)) return '';
  return new Intl.DateTimeFormat(
    options.locale ?? 'en',
    options.format ?? { year: 'numeric', month: 'short', day: 'numeric' },
  ).format(new Date(time));
}

/**
 * Wording for a scheduled release ("coming soon", `TitleCard.comingSoon` / `availableFrom`), in the viewer's
 * time zone: "Coming December 12" for a title, "Season 2 · Coming December 12" for a show's next season. A date
 * in another year adds the year. Empty when there is nothing scheduled (or the date has passed).
 */
export function formatComingSoon(
  coming: { availableFrom: string; seasonNumber?: number | null } | string | null | undefined,
  options: { locale?: string; now?: number } = {},
): string {
  if (!coming) return '';
  const { availableFrom, seasonNumber = null } = typeof coming === 'string' ? { availableFrom: coming } : coming;
  const time = toTime(availableFrom);
  const now = options.now ?? Date.now();
  if (!Number.isFinite(time) || time <= now) return '';
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear();
  const day = formatDate(time, {
    locale: options.locale,
    format: sameYear ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' },
  });
  return seasonNumber !== null ? `Season ${seasonNumber} · Coming ${day}` : `Coming ${day}`;
}

/** True while a scheduled release date is still in the future. */
export function isComingSoon(availableFrom: string | null | undefined, now: number = Date.now()): boolean {
  if (!availableFrom) return false;
  const time = toTime(availableFrom);
  return Number.isFinite(time) && time > now;
}
