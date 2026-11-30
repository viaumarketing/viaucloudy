'use client';

import { useApi } from '@viaucloudy/app-core';
import { ChevronLeft, ImageOff } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '@viaucloudy/api-client';
import { Badge, Button, ErrorState, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import styles from './admin.module.css';
import type { StatusStyle } from './format';

/** Layout of every admin page: optional back link, title, description, actions, then the content. */
export function AdminPage({
  title,
  description,
  actions,
  back,
  meta,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  /** Badges / facts under the title. */
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8', className)}>
      <header className="flex flex-col gap-3">
        {back && (
          <Link
            href={back.href}
            className="focus-ring -ml-1 inline-flex w-fit items-center gap-1 rounded px-1 text-sm font-medium text-muted hover:text-fg"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        {/* The title keeps a readable width: when the actions do not fit next to it they wrap below it. */}
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 sm:min-w-[min(100%,20rem)]">
            <h1 className="font-display text-2xl font-extrabold tracking-tight break-words text-fg sm:text-3xl">
              {title}
            </h1>
            {description && <p className="mt-1.5 max-w-3xl text-sm text-muted">{description}</p>}
            {meta && <div className="mt-3 flex flex-wrap items-center gap-2">{meta}</div>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </header>
      {children}
    </div>
  );
}

/** A titled panel (card) inside an admin page. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn('min-w-0 rounded-xl border border-border bg-surface', className)}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            {title && (
              <h2 id={headingId} className="font-display text-base font-bold text-fg">
                {title}
              </h2>
            )}
            {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={cn('p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

/** Badge for a status (metadata, file, subscription …). */
export function StatusBadge({ status, size = 'sm' }: { status: StatusStyle; size?: 'sm' | 'md' }) {
  return (
    <Badge variant={status.variant} size={size}>
      {status.label}
    </Badge>
  );
}

/** Definition list of facts ("Container: MKV"). */
export function Facts({
  items,
  className,
}: {
  items: ReadonlyArray<{ label: ReactNode; value: ReactNode; hidden?: boolean }>;
  className?: string;
}) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2', className)}>
      {items
        .filter((item) => !item.hidden)
        .map((item, i) => (
          <div key={i} className="min-w-0">
            <dt className="text-xs font-medium text-subtle">{item.label}</dt>
            <dd className="mt-0.5 text-sm break-words text-fg">{item.value}</dd>
          </div>
        ))}
    </dl>
  );
}

const POSTER_SIZES = {
  xs: 'w-8',
  sm: 'w-10',
  md: 'w-16',
  lg: 'w-32 sm:w-40',
} as const;

/** 2:3 poster thumbnail from an image key, with a quiet placeholder when there is none. */
export function PosterThumb({
  imageKey,
  title,
  size = 'sm',
  className,
}: {
  imageKey: string | null | undefined;
  title: string;
  size?: keyof typeof POSTER_SIZES;
  className?: string;
}) {
  const api = useApi();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [imageKey]);
  const width = size === 'lg' ? 342 : size === 'md' ? 154 : 92;
  const src = imageKey && !failed ? api.image(imageKey, width) : null;
  return (
    <div
      className={cn(
        'relative aspect-[2/3] shrink-0 overflow-hidden rounded-md bg-surface-elevated ring-1 ring-border',
        POSTER_SIZES[size],
        className,
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- artwork comes from the media server's image endpoint
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <div className="flex size-full items-center justify-center text-subtle" title={title}>
          <ImageOff className={size === 'lg' ? 'size-8' : 'size-3.5'} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

/**
 * A file-system path that keeps its end visible when it does not fit ("…/media/Movies/Inception (2010)"):
 * the folder you are in matters more than the root it lives under. The full path is in the tooltip.
 */
export function PathText({ path, className }: { path: string; className?: string }) {
  return (
    <span className={cn('block min-w-0 truncate text-left [direction:rtl]', className)} title={path}>
      <bdi dir="ltr">{path}</bdi>
    </span>
  );
}

/** Loading placeholder for a panel / page section. */
export function PanelSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-border bg-surface p-5', className)} aria-hidden="true">
      <Skeleton className="mb-4 h-5 w-40" />
      <div className="grid gap-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-4 w-full" />
        ))}
      </div>
    </div>
  );
}

/** Small "label: value" chip row used in filters summaries. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-end gap-3 [&>*]:min-w-0', className)} role="group" aria-label="Filters">
      {children}
    </div>
  );
}

/** Progress bar (0..1); indeterminate when `value` is null. */
export function ProgressBar({
  value,
  label,
  className,
  tone = 'primary',
}: {
  value: number | null;
  label: string;
  className?: string;
  tone?: 'primary' | 'success';
}) {
  const pct = value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct ?? undefined}
      aria-valuetext={pct === null ? 'In progress' : `${pct}%`}
      className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-white/10', className)}
    >
      {pct === null ? (
        <div
          className={cn(
            'absolute inset-y-0 w-1/3 rounded-full',
            styles.indeterminate,
            tone === 'success' ? 'bg-success' : 'bg-primary',
          )}
        />
      ) : (
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', tone === 'success' ? 'bg-success' : 'bg-primary')}
          style={{ width: `${pct}%` }}
        />
      )}
    </div>
  );
}

/**
 * Load failure of a detail page (a title, member or library). A 404 means it was deleted or the link is wrong:
 * "Try again" cannot help there, so it offers the way back instead.
 */
export function DetailLoadError({
  error,
  noun,
  back,
  onRetry,
  retrying,
}: {
  error: unknown;
  noun: string;
  back: { href: string; label: string };
  onRetry: () => void;
  retrying?: boolean;
}) {
  if (error instanceof ApiError && error.status === 404) {
    return (
      <ErrorState
        title={`This ${noun} does not exist`}
        description="It may have been deleted, or the link is incomplete."
        action={
          <Button asChild variant="secondary">
            <Link href={back.href}>Back to {back.label.toLowerCase()}</Link>
          </Button>
        }
      />
    );
  }
  return <ErrorState error={error} title={`This ${noun} could not load`} onRetry={onRetry} retrying={retrying} />;
}
