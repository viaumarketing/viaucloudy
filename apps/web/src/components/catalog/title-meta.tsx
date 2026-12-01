import {
  formatComingSoon,
  formatDurationMs,
  formatMaturity,
  formatQuality,
  formatRuntime,
} from '@viaucloudy/app-core';
import type { PlayTarget, Quality, TitleCard } from '@viaucloudy/contracts';
import { QUALITY_ORDER } from '@viaucloudy/contracts';
import { CalendarClock } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** What is left of a title in progress: "1h 12m", "9m" (at least "1m"). */
export const timeLeft = (positionMs: number, durationMs: number): string =>
  formatDurationMs(Math.max(1, durationMs - positionMs));

/** "2 Seasons" / "1 Season" for shows, "1h 52m" for movies. */
export function lengthLabel(title: Pick<TitleCard, 'type' | 'runtimeMinutes' | 'seasonCount'>): string {
  if (title.type === 'show') {
    const n = title.seasonCount ?? 0;
    if (n <= 0) return 'Series';
    return `${n} Season${n === 1 ? '' : 's'}`;
  }
  return formatRuntime(title.runtimeMinutes);
}

/** Certification box ("PG-13", "TV-Y7", "13+"). */
export function MaturityBadge({
  level,
  rating,
  className,
}: {
  level: number;
  rating: string | null | undefined;
  className?: string;
}) {
  const text = formatMaturity(level, rating);
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-[3px] border border-white/40 px-1.5 text-[0.6875rem] leading-none font-semibold tracking-wide text-fg',
        className,
      )}
    >
      <span className="sr-only">Rated </span>
      {text}
    </span>
  );
}

/** Best quality the viewer can stream ("4K", "Full HD", "HD") as an outlined badge. */
export function QualityBadge({
  qualities,
  className,
}: {
  qualities: readonly Quality[];
  className?: string;
}) {
  const best = bestQuality(qualities);
  if (!best) return null;
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-[3px] border border-white/40 px-1.5 text-[0.6875rem] leading-none font-bold tracking-wide text-fg',
        best === '2160p' && 'border-highlight/70 text-highlight',
        className,
      )}
      title={formatQuality(best, 'long')}
    >
      <span className="sr-only">Available in </span>
      {formatQuality(best)}
    </span>
  );
}

export function bestQuality(qualities: readonly Quality[]): Quality | null {
  let best: Quality | null = null;
  for (const q of qualities) {
    if (best === null || QUALITY_ORDER.indexOf(q) > QUALITY_ORDER.indexOf(best)) best = q;
  }
  return best;
}

/** Items separated by small dots ("2021 · 1h 52m"), skipping empty ones. */
export function DotList({ items, className }: { items: ReactNode[]; className?: string }) {
  const shown = items.filter((item) => item !== null && item !== undefined && item !== false && item !== '');
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
      {shown.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden="true" className="size-1 rounded-full bg-current opacity-50" />}
          <span>{item}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Small pill for API badges such as "New Episodes", "Recently Added", "New Episode Wednesday". */
export function CardBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-sm bg-primary-fill px-1.5 py-0.5 text-[0.625rem] leading-tight font-bold tracking-wide text-on-primary uppercase shadow-sm',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Thin progress bar (0..1). */
export function ProgressBar({
  value,
  label,
  className,
}: {
  value: number;
  /** Accessible description, e.g. "35% watched". */
  label?: string;
  className?: string;
}) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={label ?? `${pct}% watched`}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-[var(--vc-progress-track)]', className)}
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: `${Math.max(pct, value > 0 ? 3 : 0)}%` }}
      />
    </div>
  );
}

/**
 * The "coming soon" wording that replaces a title's Play button ("Coming December 12"): set when the title itself is
 * scheduled (`comingSoon.seasonNumber` null), or when nothing is playable yet (no play target) while a season is.
 * Empty when the title can be played (or the date has already passed).
 */
export function titleComingSoonLabel(
  title: Pick<TitleCard, 'comingSoon'>,
  playTarget?: PlayTarget | null,
): string {
  const coming = title.comingSoon;
  if (!coming) return '';
  if (coming.seasonNumber === null) return formatComingSoon(coming);
  return playTarget === null ? formatComingSoon(coming) : '';
}

/** "Season 2 · Coming December 12" for a show that is playable and announces its next season, else empty. */
export function nextSeasonComingLabel(title: Pick<TitleCard, 'comingSoon'>): string {
  const coming = title.comingSoon;
  return coming && coming.seasonNumber !== null ? formatComingSoon(coming) : '';
}

/** Non-interactive label shown where the Play button would be for a scheduled title. */
export function ComingSoonLabel({
  children,
  size = 'lg',
  className,
}: {
  children: ReactNode;
  size?: 'sm' | 'lg';
  className?: string;
}) {
  return (
    <span
      data-coming-soon
      className={cn(
        'inline-flex items-center justify-center gap-2 border border-dashed border-white/40 bg-black/40 font-semibold whitespace-nowrap text-fg backdrop-blur-sm select-none [&_svg]:shrink-0',
        size === 'lg'
          ? 'h-12 shrink-0 rounded-lg px-6 text-base [&_svg]:size-5'
          : 'h-10 min-w-0 rounded-full px-3.5 text-sm [&_svg]:size-4',
        className,
      )}
    >
      <CalendarClock aria-hidden="true" />
      <span className="truncate">{children}</span>
    </span>
  );
}
