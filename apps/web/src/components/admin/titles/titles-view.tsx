'use client';

import { flattenPages, formatRelativeTime, useAdminTitles, useDebouncedValue, useLibraries } from '@viaucloudy/app-core';
import type { AdminTitle } from '@viaucloudy/contracts';
import { EyeOff, Lock, Search, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  DataTable,
  ErrorState,
  FormField,
  Input,
  LoadMore,
  Select,
  type DataTableColumn,
} from '@/components/ui';
import { routes } from '@/lib/routes';
import { AdminPage, PosterThumb, StatusBadge, Toolbar } from '../admin-ui';
import { metadataStatusStyle } from '../format';
import { RefreshAllMetadataButton } from '../refresh-all-button';
import { ComingSoonBadge } from './release-date';
import {
  hasActiveTitleFilters,
  parseTitleFilters,
  titleFiltersToApi,
  titleFiltersToQuery,
  type TitleFilterState,
  type TitleStatusFilter,
} from './title-filters';

const ALL = 'all';

const STATUS_OPTIONS: Array<{ value: TitleStatusFilter | typeof ALL; label: string }> = [
  { value: ALL, label: 'Any status' },
  { value: 'matched', label: 'Matched' },
  { value: 'unmatched', label: 'Unmatched' },
  { value: 'failed', label: 'Failed' },
  { value: 'pending', label: 'Pending' },
  { value: 'locked', label: 'Locked' },
  { value: 'hidden', label: 'Hidden' },
];

/** Admin → Titles: every movie and show with search, library / type / status filters and sort. */
export function TitlesView() {
  const pathname = usePathname();
  const params = useSearchParams();
  const [filters, setFilters] = useState<TitleFilterState>(() => parseTitleFilters(new URLSearchParams(params.toString())));
  const debouncedQ = useDebouncedValue(filters.q, 300);
  const libraries = useLibraries();
  const titles = useAdminTitles(titleFiltersToApi(filters, debouncedQ));
  const rows = flattenPages(titles.data);

  // Keep the address bar in step, so filtered views can be linked and survive a reload.
  const query = titleFiltersToQuery({ ...filters, q: debouncedQ });
  const written = useRef(params.toString());
  useEffect(() => {
    written.current = query;
    if (query !== params.toString()) window.history.replaceState(window.history.state, '', query ? `${pathname}?${query}` : pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to our own filter changes
  }, [query]);
  // A navigation to this page with other filters (the Titles link in the sidebar, a dashboard link, back /
  // forward) keeps this component mounted: take the filters from the new address.
  const fromUrl = params.toString();
  useEffect(() => {
    if (fromUrl === written.current) return;
    written.current = fromUrl;
    setFilters(parseTitleFilters(new URLSearchParams(fromUrl)));
  }, [fromUrl]);

  const update = (patch: Partial<TitleFilterState>) => setFilters((f) => ({ ...f, ...patch }));
  const libraryOptions = useMemo(
    () => [{ value: ALL, label: 'All libraries' }, ...(libraries.data ?? []).map((l) => ({ value: l.id, label: l.name }))],
    [libraries.data],
  );

  const columns: Array<DataTableColumn<AdminTitle>> = [
    {
      id: 'title',
      header: 'Title',
      rowHeader: true,
      cell: (t) => (
        <div className="flex min-w-0 items-center gap-3">
          <PosterThumb imageKey={t.images.poster} title={t.title} size="sm" />
          <div className="min-w-0">
            <Link href={routes.adminTitle(t.id)} className="focus-ring block truncate rounded font-semibold text-fg hover:underline">
              {t.title}
            </Link>
            <p className="truncate text-xs font-normal text-muted">
              {[t.year, t.type === 'show' ? 'TV show' : 'Movie', t.contentRating].filter(Boolean).join(' · ')}
              {t.originalTitle && t.originalTitle !== t.title ? ` · ${t.originalTitle}` : ''}
            </p>
            {/* Phones: the status column is hidden, so the status sits under the name. */}
            <div className="mt-1 flex flex-wrap gap-1 sm:hidden">
              <StatusBadge status={metadataStatusStyle(t.metadataStatus)} />
              {t.isHidden && (
                <Badge variant="neutral" size="sm">
                  Hidden
                </Badge>
              )}
              <ComingSoonBadge availableFrom={t.availableFrom} size="sm" />
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'library',
      header: 'Library',
      className: 'hidden lg:table-cell',
      cell: (t) => <span className="text-muted">{t.libraryName}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      className: 'hidden sm:table-cell',
      cell: (t) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={metadataStatusStyle(t.metadataStatus)} />
          {t.isLocked && t.metadataStatus !== 'locked' && (
            <Badge variant="info" size="sm" title="Edited by hand: refreshes only fill empty fields">
              <Lock aria-hidden="true" />
              Locked
            </Badge>
          )}
          {t.isHidden && (
            <Badge variant="neutral" size="sm">
              <EyeOff aria-hidden="true" />
              Hidden
            </Badge>
          )}
          <ComingSoonBadge availableFrom={t.availableFrom} size="sm" />
        </div>
      ),
    },
    {
      id: 'ids',
      header: 'Provider',
      className: 'hidden xl:table-cell',
      cell: (t) => (
        <span className="text-xs whitespace-nowrap text-muted">
          {[t.tmdbId && `TMDB ${t.tmdbId}`, t.tvdbId && `TVDB ${t.tvdbId}`, t.imdbId].filter(Boolean).join(' · ') || '—'}
        </span>
      ),
    },
    {
      id: 'files',
      header: 'Files',
      align: 'right',
      className: 'hidden sm:table-cell',
      cell: (t) => (
        <div className="whitespace-nowrap tabular-nums">
          <p>
            {t.fileCount}
            {t.missingFileCount > 0 && <span className="ml-1 text-danger">({t.missingFileCount} missing)</span>}
          </p>
          {t.type === 'show' && <p className="text-xs text-muted">{t.episodeCount} episodes</p>}
        </div>
      ),
    },
    {
      id: 'updated',
      header: filters.sort === 'added' ? 'Added' : 'Updated',
      className: 'hidden md:table-cell',
      cell: (t) => {
        const at = filters.sort === 'added' ? t.addedAt : t.updatedAt;
        return (
          <time dateTime={at} className="text-xs whitespace-nowrap text-muted">
            {formatRelativeTime(at)}
          </time>
        );
      },
    },
  ];

  return (
    <AdminPage
      title="Titles"
      description="Every movie and show in your libraries. Open one to fix its match, edit its details, or hide it from viewers."
      actions={<RefreshAllMetadataButton />}
    >
      <Toolbar>
        <FormField label="Search titles" hideLabel className="w-full sm:w-72">
          <Input
            type="search"
            size="sm"
            value={filters.q}
            onChange={(e) => update({ q: e.target.value })}
            placeholder="Title, TMDB / TVDB / IMDb id"
            startAdornment={<Search aria-hidden="true" />}
          />
        </FormField>
        <FormField label="Library" hideLabel className="w-full sm:w-48">
          <Select
            size="sm"
            aria-label="Library"
            value={filters.libraryId ?? ALL}
            onValueChange={(v) => update({ libraryId: v === ALL ? null : v })}
            options={libraryOptions}
          />
        </FormField>
        <FormField label="Type" hideLabel className="w-[calc(50%-0.375rem)] sm:w-36">
          <Select
            size="sm"
            aria-label="Type"
            value={filters.type ?? ALL}
            onValueChange={(v) => update({ type: v === ALL ? null : (v as 'movie' | 'show') })}
            options={[
              { value: ALL, label: 'All types' },
              { value: 'movie', label: 'Movies' },
              { value: 'show', label: 'TV shows' },
            ]}
          />
        </FormField>
        <FormField label="Status" hideLabel className="w-[calc(50%-0.375rem)] sm:w-40">
          <Select
            size="sm"
            aria-label="Status"
            value={filters.status ?? ALL}
            onValueChange={(v) => update({ status: v === ALL ? null : (v as TitleStatusFilter) })}
            options={STATUS_OPTIONS}
          />
        </FormField>
        <FormField label="Sort" hideLabel className="w-full sm:w-44">
          <Select
            size="sm"
            aria-label="Sort"
            value={filters.sort}
            onValueChange={(v) => update({ sort: v })}
            options={[
              { value: 'title', label: 'Sort: A to Z' },
              { value: 'added', label: 'Sort: Recently added' },
              { value: 'updated', label: 'Sort: Recently updated' },
            ]}
          />
        </FormField>
        {hasActiveTitleFilters(filters) && (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<X aria-hidden="true" />}
            onClick={() => setFilters((f) => ({ q: '', libraryId: null, type: null, status: null, sort: f.sort }))}
          >
            Clear filters
          </Button>
        )}
      </Toolbar>

      {titles.isError && rows.length === 0 ? (
        <ErrorState error={titles.error} onRetry={() => void titles.refetch()} retrying={titles.isFetching} />
      ) : (
        <div className={titles.isPlaceholderData ? 'opacity-70 transition-opacity' : undefined}>
          <DataTable
            caption="Titles"
            columns={columns}
            data={rows}
            rowKey={(t) => t.id}
            loading={titles.isPending}
            empty={
              hasActiveTitleFilters(filters)
                ? 'No titles match these filters.'
                : 'No titles yet. Add a library and scan it to fill the catalog.'
            }
          />
        </div>
      )}
      <LoadMore
        hasMore={!!titles.hasNextPage}
        loading={titles.isFetchingNextPage}
        onLoadMore={() => void titles.fetchNextPage()}
        label="Show more titles"
      />
    </AdminPage>
  );
}
