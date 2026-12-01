'use client';

import { useRow } from '@viaucloudy/app-core';
import type { Row, RowItem } from '@viaucloudy/contracts';
import { rowItemsForWidth } from '@viaucloudy/design-tokens';
import { ChevronLeft, ChevronRight, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { closeAllPreviews } from './preview-store';
import {
  canPageNext,
  canPagePrev,
  cardsPerPage,
  clampOffset,
  edgeOf,
  offsetToReveal,
  pageIndicator,
  pageNext,
  pagePrev,
  shouldLoadMore,
  uniqueById,
} from './row-paging';
import { TitleCard, type CardVariant } from './title-card';
import { useCanHover, useViewportWidth } from './use-media';

/** Horizontal page gutter shared by rows, billboard copy and page headers. */
export const GUTTER = 'px-4 sm:px-6 lg:px-12 3xl:px-16';

/** Card variant a row kind is drawn with. */
export function variantForRow(row: Pick<Row, 'kind'>, kids = false): CardVariant {
  if (kids) return 'kids';
  if (row.kind === 'top10') return 'top10';
  if (row.kind === 'continue_watching') return 'continue';
  return 'landscape';
}

/** Cards per row for a viewport width (design tokens), fewer and larger for Kids posters. */
export function itemsPerRow(width: number, variant: CardVariant): number {
  const base = rowItemsForWidth(width);
  if (variant === 'kids') return width < 480 ? 2.2 : Math.max(2.3, base - 1);
  return base;
}

/** Where a row title links to ("Explore all"), when the row is a browsable listing. */
function rowHref(row: Row): string | null {
  const genre = /^genre:([a-z0-9-]+)(?:@(movies|shows))?$/.exec(row.id);
  if (genre?.[1]) {
    return genre[2] ? `${routes.genre(genre[1])}?type=${genre[2]}` : routes.genre(genre[1]);
  }
  if (row.kind === 'my_list') return routes.myList;
  if (row.id === 'new' || row.id === 'coming' || row.id === 'upcoming' || row.id.startsWith('top10'))
    return routes.newAndPopular;
  return null;
}

export interface CatalogRowProps {
  row: Row;
  /** Kids home: big rounded posters, no hover previews. */
  kids?: boolean;
  /** First rows load their artwork eagerly. */
  priority?: boolean;
  className?: string;
}

/**
 * A titled, horizontally paged row of cards — exactly the row the API returned, continued page by page through
 * `GET /catalog/rows/{id}`. Mouse / trackpad: arrows page through whole pages, the next page is fetched ahead,
 * cards preview on hover. Keyboard: one tab stop per row, ←/→/Home/End move between cards and page along.
 * Touch: native swipe with snap points, more cards load near the end.
 */
export function CatalogRow({ row, kids = false, priority = false, className }: CatalogRowProps) {
  const variant = variantForRow(row, kids);
  const width = useViewportWidth();
  const canHover = useCanHover();
  const perRow = itemsPerRow(width, variant);
  const query = useRow(row.hasMore ? row.id : null, { seed: row });

  const items = useMemo<RowItem[]>(() => {
    const later = query.data?.pages.slice(1).flatMap((page) => page.items) ?? [];
    return uniqueById([...row.items, ...later]);
  }, [row.items, query.data]);
  const hasMore = query.data ? query.hasNextPage : row.hasMore;
  const loadingMore = query.isFetchingNextPage;
  // The last request for more cards failed: stop asking on our own (no request loop), offer a retry instead.
  const loadFailed = query.isFetchNextPageError && !loadingMore;
  const fetchNext = query.fetchNextPage;
  const enabled = query.isEnabled;
  // A new identity once the query is enabled (profile ready), so the tracks ask again. Deferred: the tracks call
  // it from their effects, which run before this component's — the query observer must see its new key first.
  const loadMore = useCallback(() => {
    if (enabled) queueMicrotask(() => void fetchNext());
  }, [fetchNext, enabled]);

  const href = rowHref(row);
  const sizes = `${Math.ceil(100 / perRow)}vw`;

  if (items.length === 0) return null;

  return (
    <section
      // Named by the row title alone (the heading's link adds "explore all").
      aria-label={row.title}
      className={cn('group/row relative has-[[data-preview-open]]:z-30', className)}
    >
      <div className={cn('mb-2 flex items-baseline gap-3 sm:mb-3', GUTTER)}>
        <h2
          className={cn(
            'font-display font-bold tracking-tight',
            kids ? 'text-xl text-[#10183a] sm:text-2xl' : 'text-lg text-fg sm:text-xl',
          )}
        >
          {href ? (
            <Link
              href={href}
              // "Top 10 Today, explore all" (the flex layout would otherwise name it "Top 10 TodayExplore all").
              aria-label={`${row.title}, explore all`}
              className="group/title focus-ring inline-flex items-baseline gap-1.5 rounded"
            >
              {row.title}
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex items-center text-xs font-semibold opacity-0 transition-[opacity,transform] duration-200 group-hover/row:opacity-100 group-focus-visible/title:opacity-100 max-md:hidden',
                  kids ? 'text-[#2a3a7a]' : 'text-primary-hover',
                )}
              >
                Explore all
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </span>
            </Link>
          ) : (
            row.title
          )}
        </h2>
      </div>
      {canHover ? (
        <PagedTrack
          rowId={row.id}
          items={items}
          variant={variant}
          perRow={cardsPerPage(perRow)}
          sizes={sizes}
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadFailed={loadFailed}
          onLoadMore={loadMore}
          priority={priority}
          title={row.title}
          kids={kids}
        />
      ) : (
        <SwipeTrack
          rowId={row.id}
          items={items}
          variant={variant}
          perRow={perRow}
          sizes={sizes}
          hasMore={hasMore}
          loadingMore={loadingMore}
          loadFailed={loadFailed}
          onLoadMore={loadMore}
          priority={priority}
        />
      )}
    </section>
  );
}

interface TrackProps {
  rowId: string;
  items: RowItem[];
  variant: CardVariant;
  perRow: number;
  sizes: string;
  hasMore: boolean;
  loadingMore: boolean;
  /** Loading the next page failed: no automatic retries, the row ends with a "try again" tile. */
  loadFailed: boolean;
  onLoadMore: () => void;
  priority: boolean;
}

/** End of a row whose next page failed to load: a card-sized "try again" button. */
function RetryTile({ variant, onRetry }: { variant: CardVariant; onRetry: () => void }) {
  const kids = variant === 'kids';
  return (
    <button
      type="button"
      onClick={onRetry}
      className={cn(
        'focus-ring flex w-full flex-col items-center justify-center gap-2 border-2 border-dashed p-3 text-center text-xs font-semibold transition-colors',
        variant === 'top10'
          ? 'ml-auto aspect-[2/3] w-[56%]'
          : kids || variant === 'poster'
            ? 'aspect-[2/3]'
            : 'aspect-video',
        kids
          ? 'rounded-3xl border-[#10183a]/25 bg-white/60 text-[#10183a] hover:bg-white/80'
          : 'rounded-md border-white/20 bg-white/[0.03] text-muted hover:border-white/40 hover:text-fg',
      )}
    >
      <RotateCw className="size-5" aria-hidden="true" />
      <span>Couldn’t load more titles</span>
      <span className="underline underline-offset-2">Try again</span>
    </button>
  );
}

/** Placeholder card while the next page of a row loads. */
function CardSkeleton({ variant }: { variant: CardVariant }) {
  if (variant === 'top10') return <Skeleton className="ml-auto aspect-[2/3] w-[56%]" />;
  if (variant === 'kids') return <Skeleton className="aspect-[2/3] rounded-3xl bg-[#10183a]/10" />;
  if (variant === 'poster') return <Skeleton className="aspect-[2/3]" />;
  return <Skeleton className="aspect-video" />;
}

function PagedTrack({
  rowId,
  items,
  variant,
  perRow,
  sizes,
  hasMore,
  loadingMore,
  loadFailed,
  onLoadMore,
  priority,
  title,
  kids,
}: TrackProps & { title: string; kids: boolean }) {
  const [offset, setOffset] = useState(0);
  // The card in the tab order, kept by id so it stays the same card when one before it leaves the row (e.g.
  // removed from Continue Watching); its index is the fallback once the card itself is gone.
  const [active, setActiveState] = useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  const setActive = (index: number) => setActiveState({ id: items[index]?.id ?? null, index });
  const links = useRef<Array<HTMLAnchorElement | null>>([]);
  // Placeholders stand in for the page being fetched, so "next" can move on at once.
  const placeholders = hasMore && !loadFailed ? perRow : 0;
  // The retry tile takes a card's place at the end of the row.
  const tiles = items.length + (loadFailed ? 1 : 0);
  const total = tiles + placeholders;
  const current = clampOffset(offset, perRow, total);
  const activeById = active.id === null ? -1 : items.findIndex((item) => item.id === active.id);
  const activeIndex = activeById >= 0 ? activeById : Math.max(0, Math.min(active.index, items.length - 1));

  useEffect(() => {
    if (!loadFailed && shouldLoadMore(current, perRow, items.length, hasMore, loadingMore)) onLoadMore();
  }, [current, perRow, items.length, hasMore, loadingMore, loadFailed, onLoadMore]);

  const moveTo = (next: number) => {
    closeAllPreviews();
    setOffset(next);
    if (activeIndex < next || activeIndex >= next + perRow) setActive(Math.min(next, items.length - 1));
  };

  const focusCard = (index: number) => {
    const target = Math.max(0, Math.min(index, items.length - 1));
    setActive(target);
    const nextOffset = offsetToReveal(target, current, perRow, total);
    if (nextOffset !== current) {
      closeAllPreviews();
      setOffset(nextOffset);
    }
    links.current[target]?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
    const keys: Record<string, number> = {
      ArrowRight: activeIndex + 1,
      ArrowLeft: activeIndex - 1,
      Home: 0,
      End: items.length - 1,
    };
    const target = keys[event.key];
    if (target === undefined || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    focusCard(target);
  };

  const { current: page, count } = pageIndicator(current, perRow, tiles);
  const prev = canPagePrev(current);
  const next = canPageNext(current, perRow, tiles, hasMore && !loadFailed);

  return (
    <div className="relative overflow-x-clip">
      {count > 1 && (
        <ol
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -top-5 right-0 flex gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 sm:-top-6',
            GUTTER,
          )}
        >
          {Array.from({ length: count }, (_, i) => (
            <li
              key={i}
              className={cn(
                'h-0.5 w-3 rounded-full',
                i === page ? (kids ? 'bg-[#10183a]' : 'bg-fg') : kids ? 'bg-[#10183a]/25' : 'bg-white/25',
              )}
            />
          ))}
        </ol>
      )}
      <div className={GUTTER}>
        <ul
          className="flex transition-transform duration-[700ms] ease-brand will-change-transform"
          style={{ transform: `translate3d(calc(${-current} * 100% / ${perRow}), 0, 0)` }}
        >
          {items.map((item, index) => {
            const visible = index >= current && index < current + perRow;
            return (
              <li
                key={item.id}
                className={cn('shrink-0 px-[0.3rem]', kids && 'px-2 py-3', !visible && 'pointer-events-none')}
                style={{ flexBasis: `calc(100% / ${perRow})` }}
              >
                <TitleCard
                  item={item}
                  variant={variant}
                  sizes={sizes}
                  previewKey={`${rowId}:${item.id}`}
                  preview={visible}
                  edge={edgeOf(index, current, perRow)}
                  tabIndex={index === activeIndex ? 0 : -1}
                  linkRef={(el) => {
                    links.current[index] = el;
                  }}
                  onLinkFocus={() => setActive(index)}
                  onLinkKeyDown={onKeyDown}
                  priority={priority && index < perRow}
                />
              </li>
            );
          })}
          {loadFailed && (
            <li
              className={cn('shrink-0 px-[0.3rem]', kids && 'px-2 py-3')}
              style={{ flexBasis: `calc(100% / ${perRow})` }}
            >
              <RetryTile variant={variant} onRetry={onLoadMore} />
            </li>
          )}
          {Array.from({ length: placeholders }, (_, i) => (
            <li
              key={`placeholder-${i}`}
              aria-hidden="true"
              className={cn('shrink-0 px-[0.3rem]', kids && 'px-2 py-3')}
              style={{ flexBasis: `calc(100% / ${perRow})` }}
            >
              <CardSkeleton variant={variant} />
            </li>
          ))}
        </ul>
      </div>
      {prev && (
        <ArrowButton
          direction="prev"
          kids={kids}
          label={`Previous titles in ${title}`}
          onClick={() => moveTo(pagePrev(current, perRow))}
        />
      )}
      {next && (
        <ArrowButton
          direction="next"
          kids={kids}
          label={`More titles in ${title}`}
          onClick={() => moveTo(pageNext(current, perRow, total))}
        />
      )}
    </div>
  );
}

function ArrowButton({
  direction,
  label,
  onClick,
  kids,
}: {
  direction: 'prev' | 'next';
  label: string;
  onClick: () => void;
  kids: boolean;
}) {
  const Icon = direction === 'prev' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={label}
      // The cards are reachable with the arrow keys; the paging buttons are for the mouse.
      tabIndex={-1}
      onClick={onClick}
      className={cn(
        'group/arrow absolute inset-y-0 z-20 flex w-4 items-center justify-center opacity-0 transition-opacity duration-200 group-hover/row:opacity-100 group-has-[[data-preview-open]]/row:opacity-0 sm:w-6 lg:w-12 3xl:w-16',
        direction === 'prev' ? 'left-0 rounded-r-md' : 'right-0 rounded-l-md',
        kids ? 'bg-white/70 text-[#10183a] hover:bg-white/90' : 'bg-black/55 text-white hover:bg-black/70',
      )}
    >
      <Icon
        className="size-7 transition-transform duration-200 group-hover/arrow:scale-125 lg:size-9"
        aria-hidden="true"
      />
    </button>
  );
}

function SwipeTrack({
  rowId,
  items,
  variant,
  perRow,
  sizes,
  hasMore,
  loadingMore,
  loadFailed,
  onLoadMore,
  priority,
}: TrackProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLLIElement>(null);
  const latest = useRef({ hasMore: hasMore && !loadFailed, loadingMore, onLoadMore });
  useEffect(() => {
    latest.current = { hasMore: hasMore && !loadFailed, loadingMore, onLoadMore };
  });

  useEffect(() => {
    const root = scroller.current;
    const target = sentinel.current;
    if (!root || !target || !hasMore || loadFailed || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const { hasMore: more, loadingMore: busy, onLoadMore: load } = latest.current;
        if (entries.some((e) => e.isIntersecting) && more && !busy) load();
      },
      { root, rootMargin: '0px 100% 0px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
    // onLoadMore: a new identity once the row query is enabled, so a sentinel already in view asks again.
  }, [hasMore, loadFailed, items.length, onLoadMore]);

  const kids = variant === 'kids';
  return (
    <div
      ref={scroller}
      className={cn(
        'scrollbar-none snap-x snap-mandatory overflow-x-auto overscroll-x-contain scroll-px-4 sm:scroll-px-6',
        GUTTER,
      )}
    >
      <ul className={cn('flex', kids && 'py-3')}>
        {items.map((item, index) => (
          <li
            key={item.id}
            className={cn('shrink-0 snap-start px-1', kids && 'px-1.5')}
            style={{ flexBasis: `calc(100% / ${perRow})` }}
          >
            <TitleCard
              item={item}
              variant={variant}
              sizes={sizes}
              previewKey={`${rowId}:${item.id}`}
              priority={priority && index < Math.ceil(perRow)}
            />
          </li>
        ))}
        {hasMore && !loadFailed && (
          <li
            ref={sentinel}
            aria-hidden="true"
            className="shrink-0 px-1"
            style={{ flexBasis: `calc(100% / ${perRow})` }}
          >
            <CardSkeleton variant={variant} />
          </li>
        )}
        {loadFailed && (
          <li className="shrink-0 px-1" style={{ flexBasis: `calc(100% / ${perRow})` }}>
            <RetryTile variant={variant} onRetry={onLoadMore} />
          </li>
        )}
        {/* Keeps the end gutter: trailing padding of a scroller is not scrollable everywhere. */}
        <li aria-hidden="true" className="w-3 shrink-0 sm:w-5 lg:w-11" />
      </ul>
    </div>
  );
}

/** Loading state of a row: title bar + a page of card placeholders. */
export function RowSkeleton({
  variant = 'landscape',
  kids = false,
}: {
  variant?: CardVariant;
  kids?: boolean;
}) {
  const width = useViewportWidth();
  const perRow = itemsPerRow(width, kids ? 'kids' : variant);
  const count = Math.ceil(perRow);
  return (
    <div aria-hidden="true" className="overflow-hidden">
      <div className={cn('mb-3', GUTTER)}>
        <Skeleton className={cn('h-5 w-44', kids && 'bg-[#10183a]/10')} />
      </div>
      <div className={cn('flex', GUTTER)}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="shrink-0 px-[0.3rem]" style={{ flexBasis: `calc(100% / ${perRow})` }}>
            <CardSkeleton variant={kids ? 'kids' : variant} />
          </div>
        ))}
      </div>
    </div>
  );
}
