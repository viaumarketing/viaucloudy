'use client';

import type { RowItem, TitleCard as TitleCardData } from '@viaucloudy/contracts';
import { rowItemsForWidth } from '@viaucloudy/design-tokens';
import type { ReactNode } from 'react';
import { ErrorState, LoadMore, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { TitleCard } from './title-card';
import { useCanHover, useViewportWidth } from './use-media';

export type GridVariant = 'landscape' | 'poster';

/** Columns of a title grid: the row density (design tokens), one more for the narrower posters. */
export function gridColumns(width: number, variant: GridVariant): number {
  const base = Math.max(2, Math.floor(rowItemsForWidth(width)));
  return variant === 'poster' ? base + 1 : base;
}

export interface TitleGridProps {
  items: ReadonlyArray<TitleCardData | RowItem>;
  variant?: GridVariant;
  /** Prefix for preview keys (unique per grid on a page). */
  id: string;
  /** Extra control drawn over each card (e.g. "Remove from My List"). */
  renderAction?: (item: TitleCardData) => ReactNode;
  /** Accessible name of the list. */
  label?: string;
  /** Cap on the columns (a grid inside the title modal is narrower than the viewport). */
  maxColumns?: number;
  /** Hover previews (default on mouse devices); off inside the title modal. */
  previews?: boolean;
  className?: string;
}

/** Responsive grid of title cards (search, genres, My List, people, "More like this"). */
export function TitleGrid({
  items,
  variant = 'landscape',
  id,
  renderAction,
  label,
  maxColumns,
  previews = true,
  className,
}: TitleGridProps) {
  const width = useViewportWidth();
  const canHover = useCanHover() && previews;
  const columns = Math.min(gridColumns(width, variant), maxColumns ?? Infinity);
  return (
    <ul
      aria-label={label}
      className={cn('grid gap-x-2 gap-y-6 sm:gap-x-2.5 sm:gap-y-8', className)}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {items.map((item, index) => {
        const column = index % columns;
        const edge = column === 0 ? 'start' : column === columns - 1 ? 'end' : 'center';
        return (
          <li key={item.id} className="group/grid-item relative has-[[data-preview-open]]:z-30">
            <TitleCard
              item={item}
              variant={variant}
              sizes={`${Math.ceil(100 / columns)}vw`}
              previewKey={`${id}:${item.id}`}
              preview={canHover}
              edge={columns === 1 ? 'center' : edge}
              priority={index < columns}
            />
            {renderAction && (
              <div
                className={cn(
                  'absolute top-2 right-2 z-[5] transition-opacity',
                  canHover &&
                    'opacity-0 group-hover/grid-item:opacity-100 group-focus-within/grid-item:opacity-100 group-has-[[data-preview-open]]/grid-item:hidden',
                )}
              >
                {renderAction(item)}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TitleGridSkeleton({
  count,
  variant = 'landscape',
  maxColumns,
  className,
}: {
  count?: number;
  variant?: GridVariant;
  maxColumns?: number;
  className?: string;
}) {
  const width = useViewportWidth();
  const columns = Math.min(gridColumns(width, variant), maxColumns ?? Infinity);
  return (
    <div
      aria-hidden="true"
      className={cn('grid gap-x-2 gap-y-6 sm:gap-x-2.5 sm:gap-y-8', className)}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: count ?? columns * 3 }, (_, i) => (
        <Skeleton key={i} className={variant === 'poster' ? 'aspect-[2/3]' : 'aspect-video'} />
      ))}
    </div>
  );
}

/**
 * "Load more" under an infinite grid (loads on its own when scrolled into view). When loading the next page
 * failed it stops — an automatic loader would ask again at once, in a loop — and offers "Try again" instead.
 */
export function GridPager({
  hasMore,
  loading,
  error,
  onLoadMore,
  label,
  className,
}: {
  hasMore: boolean;
  loading: boolean;
  /** The error of the last next-page request (`isFetchNextPageError`), or null. */
  error: unknown;
  onLoadMore: () => void;
  label?: string;
  className?: string;
}) {
  if (error && !loading) {
    return (
      <ErrorState
        size="sm"
        error={error}
        title="We couldn’t load more titles"
        onRetry={onLoadMore}
        className={className}
      />
    );
  }
  return (
    <LoadMore
      auto
      hasMore={hasMore}
      loading={loading}
      onLoadMore={onLoadMore}
      label={label}
      className={className}
    />
  );
}
