'use client';

import { flattenPages, useBrowse, useGenres, useSession } from '@viaucloudy/app-core';
import type { BrowseSort, CatalogType } from '@viaucloudy/contracts';
import { Shapes } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Button, EmptyState, ErrorState, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes, withParams } from '@/lib/routes';
import { SORT_OPTIONS } from './browse-params';
import { GUTTER } from './catalog-row';
import { GenrePicker } from './genre-picker';
import { isMissingResource } from './links';
import { GridPager, TitleGrid, TitleGridSkeleton } from './title-grid';
import { useDocumentTitle } from './use-document-title';

const TYPES: Array<{ value: CatalogType; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'shows', label: 'Shows' },
  { value: 'movies', label: 'Movies' },
];

/** "science-fiction" → "Science Fiction" until the genre list names it. */
const prettySlug = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** /browse/genre/{slug}?type=&sort= — every title of a genre, sortable, loading more while scrolling. */
export function GenreView({ slug, type, sort }: { slug: string; type: CatalogType; sort: BrowseSort }) {
  const router = useRouter();
  const pathname = usePathname();
  const genres = useGenres('all');
  const browse = useBrowse({ genre: slug, type, sort, limit: 42 });
  const items = flattenPages(browse.data);
  const { isKidsProfile } = useSession();
  // An unknown genre (an old or mistyped link) is a 404 of the browse endpoint, not a failure to retry.
  const unknownGenre = !browse.isFetchNextPageError && isMissingResource(browse.error);
  const known = genres.data?.find((g) => g.slug === slug)?.name;
  // A mistyped link (or an id instead of the slug) must not become a made-up heading.
  const name = known ?? (unknownGenre ? 'Genre not found' : prettySlug(slug));
  useDocumentTitle(name);

  const setParams = (next: { type?: CatalogType; sort?: BrowseSort }) => {
    const t = next.type ?? type;
    const s = next.sort ?? sort;
    router.replace(
      withParams(pathname, { type: t === 'all' ? null : t, sort: s === 'popularity' ? null : s }),
      {
        scroll: false,
      },
    );
  };

  return (
    <div className={cn('pt-24 lg:pt-28', GUTTER)}>
      <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="grid gap-2">
          <nav aria-label="Breadcrumb" className="text-sm text-muted">
            <Link
              href={
                isKidsProfile
                  ? routes.kids
                  : type === 'shows'
                    ? routes.shows
                    : type === 'movies'
                      ? routes.movies
                      : routes.browse
              }
              className="focus-ring rounded hover:text-fg"
            >
              {isKidsProfile ? 'Home' : type === 'shows' ? 'Shows' : type === 'movies' ? 'Movies' : 'Home'}
            </Link>
            <span aria-hidden="true"> / </span>
            <span>Genres</span>
          </nav>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">{name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Show" className="flex rounded-lg bg-white/5 p-1">
            {TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={type === t.value}
                onClick={() => setParams({ type: t.value })}
                className={cn(
                  'focus-ring rounded-md px-3 py-1.5 text-sm font-semibold transition-colors',
                  type === t.value ? 'bg-white/14 text-fg' : 'text-muted hover:text-fg',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {/* Phones: sort and genre share a row. */}
          <div className="flex w-full gap-3 sm:w-auto">
            <Select
              aria-label="Sort by"
              size="sm"
              value={sort}
              onValueChange={(v) => setParams({ sort: v })}
              options={SORT_OPTIONS}
              className="min-w-0 flex-1 sm:w-44 sm:flex-none"
            />
            <GenrePicker type={type} value={slug} className="min-w-0 flex-1 sm:w-48 sm:flex-none" />
          </div>
        </div>
      </header>

      <div className="mt-8">
        {unknownGenre ? (
          <EmptyState
            size="lg"
            icon={<Shapes aria-hidden="true" />}
            title="This genre isn’t available"
            description="It may have been renamed, or none of its titles are available on this profile."
            action={
              <Button asChild>
                <Link href={isKidsProfile ? routes.kids : routes.browse}>Browse titles</Link>
              </Button>
            }
          />
        ) : browse.isError && items.length === 0 ? (
          <ErrorState
            error={browse.error}
            title="We couldn’t load this genre"
            onRetry={() => void browse.refetch()}
            retrying={browse.isRefetching}
          />
        ) : browse.isPending ? (
          <TitleGridSkeleton />
        ) : items.length === 0 ? (
          <EmptyState
            size="lg"
            icon={<Shapes aria-hidden="true" />}
            title={`No ${type === 'all' ? 'titles' : type} in ${name} yet`}
            description="Try another genre, or switch between shows and movies."
            action={
              type !== 'all' ? (
                <Button variant="secondary" onClick={() => setParams({ type: 'all' })}>
                  Show all {name} titles
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className={cn('transition-opacity', browse.isPlaceholderData && 'opacity-60')}>
            <TitleGrid id={`genre:${slug}`} items={items} label={`${name} titles`} />
            <GridPager
              hasMore={browse.hasNextPage}
              loading={browse.isFetchingNextPage}
              error={browse.isFetchNextPageError ? browse.error : null}
              onLoadMore={() => void browse.fetchNextPage()}
              label="Show more titles"
              className="pt-10"
            />
          </div>
        )}
      </div>
    </div>
  );
}
