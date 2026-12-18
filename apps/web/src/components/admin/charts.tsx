'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';

/** Headline number with a label, optional hint and link (the dashboard's stat tiles). */
export function StatCard({
  label,
  value,
  hint,
  icon,
  href,
  loading,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  href?: string;
  loading?: boolean;
  tone?: 'default' | 'warning';
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-medium text-muted">{label}</p>
        {icon && (
          <span
            className={cn(
              'hidden size-8 shrink-0 items-center justify-center rounded-lg sm:flex [&_svg]:size-4',
              tone === 'warning' ? 'bg-warning/12 text-warning' : 'bg-primary/12 text-primary-hover',
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-8 w-24" />
      ) : (
        <p className="mt-2 truncate font-display text-2xl font-extrabold tracking-tight text-fg tabular-nums sm:text-3xl">{value}</p>
      )}
      {hint &&
        (loading ? <Skeleton className="mt-2 h-3.5 w-32" /> : <p className="mt-1 text-xs text-muted">{hint}</p>)}
    </>
  );
  const className = 'block min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5';
  return href ? (
    <Link
      href={href}
      className={cn(className, 'focus-ring transition-colors hover:border-border-strong hover:bg-surface-hover')}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export interface BarDatum {
  id: string;
  label: string;
  value: number;
  /** Shown next to the bar instead of the raw value. */
  valueLabel?: string;
  href?: string;
}

/**
 * Horizontal bar chart for one measure (e.g. people per access level). Bars are drawn with HTML so labels wrap and
 * stay readable at any width. Each bar is a list item that reads as "label: value" (the bar itself is
 * decorative), and linked labels are ordinary, visible links for keyboard users.
 */
export function BarChart({
  data,
  caption,
  unit,
  loading,
  empty = 'No data yet.',
  className,
}: {
  data: ReadonlyArray<BarDatum>;
  /** Names the chart (the list's accessible name). */
  caption: string;
  /** What the values count ("People"), for screen readers. */
  unit: string;
  loading?: boolean;
  empty?: ReactNode;
  className?: string;
}) {
  const id = useId();
  if (loading) {
    return (
      <div className={cn('grid gap-3', className)} aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-6" style={{ width: `${90 - i * 15}%` }} />
        ))}
      </div>
    );
  }
  if (data.length === 0) return <p className={cn('py-6 text-center text-sm text-muted', className)}>{empty}</p>;
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure className={cn('m-0', className)} aria-labelledby={`${id}-caption`}>
      <figcaption id={`${id}-caption`} className="sr-only">
        {caption}
      </figcaption>
      <ul className="grid grid-cols-1 gap-2.5" aria-labelledby={`${id}-caption`}>
        {data.map((d) => {
          const pct = d.value === 0 ? 0 : Math.max(2, (d.value / max) * 100);
          const valueText = d.valueLabel ?? d.value.toLocaleString('en');
          const label = d.href ? (
            <Link href={d.href} className="focus-ring truncate rounded hover:text-fg hover:underline">
              {d.label}
            </Link>
          ) : (
            <span className="truncate">{d.label}</span>
          );
          return (
            <li key={d.id} className="group grid gap-1" title={`${d.label}: ${valueText}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm text-muted">
                {label}
                <span className="shrink-0 font-semibold text-fg tabular-nums">
                  <span className="sr-only">: </span>
                  {valueText}
                  {d.valueLabel ? null : <span className="sr-only"> {unit.toLowerCase()}</span>}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.06]" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-primary transition-[width,background-color] duration-500 group-hover:bg-primary-hover"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

export interface Segment {
  id: string;
  label: string;
  value: number;
  /** Tailwind background class of the segment and its legend swatch. */
  colorClass: string;
}

/**
 * One bar split into parts (e.g. with access / waiting for access) with a legend that names every part and its value,
 * so color is never the only cue.
 */
export function SegmentedBar({
  segments,
  caption,
  className,
}: {
  segments: ReadonlyArray<Segment>;
  caption: string;
  className?: string;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const visible = segments.filter((s) => s.value > 0);
  return (
    <figure className={cn('m-0 grid gap-3', className)}>
      <figcaption className="sr-only">{caption}</figcaption>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden="true">
        {visible.map((s) => (
          <div
            key={s.id}
            className={cn('h-full first:rounded-l-full last:rounded-r-full', s.colorClass)}
            style={{ width: `${(s.value / Math.max(1, total)) * 100}%` }}
            title={`${s.label}: ${s.value}`}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {segments.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-muted">
            <span className={cn('size-2.5 rounded-sm', s.colorClass)} aria-hidden="true" />
            {s.label}
            <span className="font-semibold text-fg tabular-nums">{s.value.toLocaleString('en')}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
