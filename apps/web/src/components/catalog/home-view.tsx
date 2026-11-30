'use client';

import { useHome, useSession } from '@viaucloudy/app-core';
import type { CatalogType } from '@viaucloudy/contracts';
import { Clapperboard } from 'lucide-react';
import Link from 'next/link';
import { Button, EmptyState, ErrorState } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { Billboard, BillboardSkeleton } from './billboard';
import { CatalogRow, GUTTER, RowSkeleton } from './catalog-row';
import { GenrePicker } from './genre-picker';

const PAGE_TITLES: Record<CatalogType, string> = { all: 'Home', shows: 'Shows', movies: 'Movies' };

/**
 * Home, Shows and Movies: the billboard and the rows exactly as `GET /catalog/home?type=` returns them. Shows and
 * Movies add a page title with a genre menu over the hero.
 */
export function HomeView({ type = 'all' }: { type?: CatalogType }) {
  const home = useHome(type);
  const { isStaff } = useSession();
  const title = PAGE_TITLES[type];

  const header =
    type === 'all' ? (
      <h1 className="sr-only">{title}</h1>
    ) : (
      <div
        className={cn(
          'z-20 flex items-center gap-4 sm:gap-6',
          GUTTER,
          home.data?.billboard
            ? 'absolute inset-x-0 top-16 pt-3 lg:top-[4.5rem]'
            : 'relative pt-24 pb-6 lg:pt-28',
        )}
      >
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg drop-shadow sm:text-3xl">
          {title}
        </h1>
        <GenrePicker type={type} />
      </div>
    );

  if (home.isPending) {
    return (
      <div aria-busy="true" aria-label={`Loading ${title}`}>
        {header}
        <BillboardSkeleton belowPageHeader={type !== 'all'} />
        <div className="relative z-10 grid gap-10 md:-mt-[6vw]">
          <RowSkeleton />
          <RowSkeleton variant="top10" />
          <RowSkeleton />
        </div>
      </div>
    );
  }

  if (home.isError) {
    return (
      <div>
        {header}
        <div className={cn(GUTTER, type === 'all' ? 'pt-28' : 'pt-4')}>
          <ErrorState
            size="lg"
            error={home.error}
            title="We couldn’t load your titles"
            onRetry={() => void home.refetch()}
            retrying={home.isRefetching}
          />
        </div>
      </div>
    );
  }

  const { billboard, rows } = home.data;
  if (!billboard && rows.length === 0) {
    return (
      <div>
        {header}
        <div className={cn(GUTTER, type === 'all' ? 'pt-24' : 'pt-4')}>
          <EmptyState
            size="lg"
            icon={<Clapperboard aria-hidden="true" />}
            title={type === 'all' ? 'Nothing to watch yet' : `No ${title.toLowerCase()} yet`}
            description={
              isStaff
                ? 'Add a library or start a scan in the admin dashboard, and new titles will show up here.'
                : 'New titles are on their way. Check back soon.'
            }
            action={
              isStaff ? (
                <Button asChild>
                  <Link href={routes.adminLibraries}>Manage libraries</Link>
                </Button>
              ) : type !== 'all' ? (
                <Button asChild variant="secondary">
                  <Link href={routes.browse}>Back to Home</Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      {header}
      {billboard ? (
        <Billboard billboard={billboard} belowPageHeader={type !== 'all'} />
      ) : (
        <div className={type === 'all' ? 'h-24 lg:h-28' : 'h-2'} />
      )}
      <div
        className={cn(
          'relative z-10 grid grid-cols-1 gap-8 sm:gap-10 lg:gap-12',
          billboard && 'md:-mt-[6vw]',
        )}
      >
        {rows.map((row, index) => (
          <CatalogRow key={row.id} row={row} priority={index < 2} />
        ))}
      </div>
    </div>
  );
}
