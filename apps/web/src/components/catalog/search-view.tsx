'use client';

import { useGenres } from '@viaucloudy/app-core';
import { Search, SearchX, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import { EmptyState, ErrorState, Spinner } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { GUTTER } from './catalog-row';
import { genreSlugFor } from './links';
import { PersonTile } from './people';
import { TitleGrid, TitleGridSkeleton } from './title-grid';
import { useDocumentTitle } from './use-document-title';
import { useSearchQuery } from './use-search-query';

/**
 * /search: instant, typo-tolerant search synced to `?q=` — titles, people and query suggestions; popular titles
 * and genres before anything is typed; a helpful no-results state.
 */
export function SearchView() {
  const { input, setInput, search } = useSearchQuery();
  const brand = useBrandName();
  const genres = useGenres('all');
  const inputRef = useRef<HTMLInputElement>(null);
  const titlesId = useId();
  const peopleId = useId();
  const query = search.debouncedQuery;
  const data = search.data;
  const busy = search.isDebouncing || search.isFetching;
  useDocumentTitle(query ? `“${query}”` : null);

  useEffect(() => {
    // Search opens ready to type (also on phones, where the header icon brought the user here).
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const results = data?.results ?? [];
  const people = data?.people ?? [];
  const suggestions = (data?.suggestions ?? []).filter((s) => s.toLowerCase() !== query.toLowerCase());
  const nothing =
    query !== '' &&
    data !== undefined &&
    !search.isPlaceholderData &&
    results.length === 0 &&
    people.length === 0;

  const chip = (text: string) => {
    const slug = genreSlugFor(text, genres.data);
    const className =
      'focus-ring inline-flex h-9 items-center rounded-full border border-border-strong bg-white/5 px-4 text-sm font-medium text-fg transition-colors hover:border-white/40 hover:bg-white/10';
    return slug ? (
      <Link key={text} href={routes.genre(slug)} className={className}>
        {text}
      </Link>
    ) : (
      <button key={text} type="button" className={className} onClick={() => setInput(text)}>
        {text}
      </button>
    );
  };

  return (
    <div className={cn('pt-20 sm:pt-24 lg:pt-28', GUTTER)}>
      <h1 className="sr-only">Search</h1>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          inputRef.current?.blur();
        }}
        className="mx-auto max-w-3xl"
      >
        <label htmlFor="catalog-search" className="sr-only">
          Search titles, people and genres
        </label>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-4 size-5 text-muted sm:left-5 sm:size-6"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            id="catalog-search"
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Titles, people, genres"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={200}
            className="focus-ring h-14 w-full rounded-xl border border-border-strong bg-surface pr-24 pl-12 text-base text-fg placeholder:text-subtle [&::-webkit-search-cancel-button]:hidden sm:h-16 sm:pl-14 sm:text-lg"
          />
          <div className="absolute right-3 flex items-center gap-2">
            {busy && <Spinner size="sm" label="Searching" />}
            {input && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setInput('');
                  inputRef.current?.focus();
                }}
                className="focus-ring inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-white/10 hover:text-fg"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </form>

      <p className="sr-only" aria-live="polite" role="status">
        {!busy && data
          ? query
            ? `${results.length} title${results.length === 1 ? '' : 's'} and ${people.length} ${people.length === 1 ? 'person' : 'people'} found for ${query}`
            : ''
          : ''}
      </p>

      <div className="mt-8 grid grid-cols-1 gap-10 sm:mt-10">
        {search.isError ? (
          <ErrorState
            error={search.error}
            title="Search isn’t working right now"
            onRetry={() => void search.refetch()}
            retrying={search.isRefetching}
          />
        ) : !data ? (
          <TitleGridSkeleton />
        ) : nothing ? (
          <EmptyState
            size="lg"
            icon={<SearchX aria-hidden="true" />}
            title={`No matches for “${query}”`}
            description="Check the spelling, or try a different title, actor or genre."
            action={
              suggestions.length > 0 || (genres.data?.length ?? 0) > 0 ? (
                <div className="flex max-w-xl flex-wrap justify-center gap-2">
                  {(suggestions.length > 0
                    ? suggestions
                    : (genres.data ?? []).slice(0, 8).map((g) => g.name)
                  ).map(chip)}
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            {suggestions.length > 0 && (
              <section aria-label={query ? 'Related searches' : 'Explore by genre'} className="grid gap-3">
                <h2 className="text-sm font-semibold text-muted">
                  {query ? 'Related searches' : 'Explore by genre'}
                </h2>
                <div className="flex flex-wrap gap-2">{suggestions.map(chip)}</div>
              </section>
            )}
            {people.length > 0 && (
              <section aria-labelledby={peopleId} className="grid gap-4">
                <h2 id={peopleId} className="font-display text-lg font-bold text-fg sm:text-xl">
                  People
                </h2>
                <ul className="scrollbar-none -mx-4 flex gap-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                  {people.map((p) => (
                    <li key={p.id}>
                      <PersonTile person={p} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {results.length > 0 && (
              <section
                aria-labelledby={titlesId}
                className={cn('grid gap-4 transition-opacity', search.isPlaceholderData && 'opacity-60')}
              >
                <h2 id={titlesId} className="font-display text-lg font-bold text-fg sm:text-xl">
                  {query ? 'Titles' : `Popular on ${brand}`}
                </h2>
                <TitleGrid
                  id="search"
                  items={results}
                  label={query ? `Titles matching ${query}` : 'Popular titles'}
                />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
