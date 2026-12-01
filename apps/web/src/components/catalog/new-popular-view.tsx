'use client';

import { useNewAndPopular } from '@viaucloudy/app-core';
import type { Row } from '@viaucloudy/contracts';
import { CalendarClock, CalendarDays, Flame, Popcorn, Sparkles, Tv } from 'lucide-react';
import type { ReactNode } from 'react';
import { EmptyState, ErrorState } from '@/components/ui';
import { cn } from '@/lib/cn';
import { CatalogRow, GUTTER, RowSkeleton } from './catalog-row';

const anchorId = (row: Row) => `np-${row.id.replace(/[^a-z0-9]+/gi, '-')}`;

function iconFor(row: Row): ReactNode {
  if (row.id === 'coming') return <CalendarDays aria-hidden="true" />;
  if (row.id === 'upcoming') return <CalendarClock aria-hidden="true" />;
  if (row.id === 'new') return <Sparkles aria-hidden="true" />;
  if (row.id.endsWith('@shows')) return <Tv aria-hidden="true" />;
  if (row.id.endsWith('@movies')) return <Popcorn aria-hidden="true" />;
  return <Flame aria-hidden="true" />;
}

/** /browse/new — New & Popular: new on the server, coming this week, Top 10 shows and movies. */
export function NewAndPopularView() {
  const query = useNewAndPopular();
  const rows = query.data?.rows.filter((r) => r.items.length > 0) ?? [];

  return (
    <div className="pt-24 lg:pt-28">
      <header className={cn('grid gap-5', GUTTER)}>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">
          New &amp; Popular
        </h1>
        {rows.length > 1 && (
          <nav
            aria-label="Sections"
            className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {rows.map((row) => (
              <a
                key={row.id}
                href={`#${anchorId(row)}`}
                className="focus-ring inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-border-strong bg-white/5 px-4 text-sm font-semibold text-fg transition-colors hover:border-white/40 hover:bg-white/10 [&_svg]:size-4 [&_svg]:text-highlight"
              >
                {iconFor(row)}
                {row.title}
              </a>
            ))}
          </nav>
        )}
      </header>

      <div className="mt-10 grid grid-cols-1 gap-10 sm:gap-12">
        {query.isPending ? (
          <div aria-busy="true" aria-label="Loading" className="grid gap-10">
            <RowSkeleton />
            <RowSkeleton variant="top10" />
          </div>
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            title="We couldn’t load what’s new"
            onRetry={() => void query.refetch()}
            retrying={query.isRefetching}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            size="lg"
            icon={<Sparkles aria-hidden="true" />}
            title="Nothing new right now"
            description="New arrivals and this week’s most watched titles will show up here."
          />
        ) : (
          rows.map((row, i) => (
            <div key={row.id} id={anchorId(row)} className="scroll-mt-24">
              <CatalogRow row={row} priority={i < 2} />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
