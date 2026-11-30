import { formatDurationMs, formatMaturity, formatQuality, formatRuntime } from '@viaucloudy/app-core';
import type { Quality, TitleCard } from '@viaucloudy/contracts';
import { QUALITY_ORDER } from '@viaucloudy/contracts';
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
