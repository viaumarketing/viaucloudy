'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button';

export interface LoadMoreProps {
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  /** Also load when the button scrolls into view (infinite scroll); the button stays as keyboard fallback. */
  auto?: boolean;
  label?: string;
  className?: string;
}

/** "Load more" for cursor-paginated lists (`useInfiniteQuery` → hasNextPage / fetchNextPage). */
export function LoadMore({
  hasMore,
  loading,
  onLoadMore,
  auto = false,
  label = 'Load more',
  className,
}: LoadMoreProps) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ hasMore, loading, onLoadMore });
  useEffect(() => {
    latest.current = { hasMore, loading, onLoadMore };
  });

  // Re-observed whenever the button (re)appears or a page finished loading: a fresh observer reports the
  // current intersection at once, so a short page that leaves the button in view keeps loading.
  useEffect(() => {
    if (!auto || !hasMore || loading || !ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const { hasMore: more, loading: busy, onLoadMore: load } = latest.current;
        if (entries.some((e) => e.isIntersecting) && more && !busy) load();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [auto, hasMore, loading]);

  if (!hasMore) return null;
  return (
    <div ref={ref} className={cn('flex justify-center py-6', className)}>
      <Button variant="secondary" onClick={onLoadMore} loading={loading}>
        {label}
      </Button>
    </div>
  );
}

export interface PaginationProps {
  /** 1-based current page. */
  page: number;
  /** Known total, or omit for cursor lists (then `hasNext` decides). */
  pageCount?: number;
  hasNext?: boolean;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  className?: string;
}

/** Previous / next pager ("Page 2 of 7"). Works with cursor stacks where the total is unknown. */
export function Pagination({ page, pageCount, hasNext, onPageChange, disabled, className }: PaginationProps) {
  const canNext = pageCount !== undefined ? page < pageCount : !!hasNext;
  return (
    <nav aria-label="Pagination" className={cn('flex items-center justify-between gap-3 py-3', className)}>
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled || page <= 1}
        onClick={() => onPageChange(page - 1)}
        leftIcon={<ChevronLeft aria-hidden="true" />}
      >
        Previous
      </Button>
      <span className="text-sm text-muted" aria-live="polite">
        Page {page}
        {pageCount !== undefined && ` of ${pageCount}`}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled || !canNext}
        onClick={() => onPageChange(page + 1)}
        rightIcon={<ChevronRight aria-hidden="true" />}
      >
        Next
      </Button>
    </nav>
  );
}
