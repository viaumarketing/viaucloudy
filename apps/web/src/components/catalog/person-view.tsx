'use client';

import { usePerson, useSession } from '@viaucloudy/app-core';
import type { PersonDetail } from '@viaucloudy/contracts';
import { UserRound } from 'lucide-react';
import Link from 'next/link';
import { Button, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { GUTTER } from './catalog-row';
import { isMissingResource } from './links';
import { Headshot } from './people';
import { TitleGrid, TitleGridSkeleton } from './title-grid';
import { useDocumentTitle } from './use-document-title';

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * A short profile written from what the library knows about the person (their titles and genres): the API has
 * no biography text.
 */
export function personSummary(person: PersonDetail, brand: string): string {
  const titles = person.titles;
  if (titles.length === 0) return `${person.name} has no titles on ${brand} right now.`;
  const genreCount = new Map<string, number>();
  for (const t of titles) for (const g of t.genres) genreCount.set(g, (genreCount.get(g) ?? 0) + 1);
  const topGenres = [...genreCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([g]) => g.toLowerCase());
  const shows = titles.filter((t) => t.type === 'show').length;
  const movies = titles.length - shows;
  const kinds = [
    movies ? `${movies} movie${movies === 1 ? '' : 's'}` : '',
    shows ? `${shows} show${shows === 1 ? '' : 's'}` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const years = titles.map((t) => t.year).filter((y): y is number => typeof y === 'number');
  const span =
    years.length > 1 && Math.min(...years) !== Math.max(...years)
      ? ` from ${Math.min(...years)} to ${Math.max(...years)}`
      : years.length > 0
        ? ` from ${years[0]}`
        : '';
  const genres = topGenres.length ? `, mostly ${list(topGenres)}` : '';
  return `${person.name} appears in ${kinds} on ${brand}${span}${genres}.`;
}

export function PersonView({ id }: { id: string }) {
  const person = usePerson(id);
  const brand = useBrandName();
  const { isKidsProfile } = useSession();
  useDocumentTitle(person.data?.name);

  if (person.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading" className={cn('pt-24 lg:pt-32', GUTTER)}>
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-end">
          <Skeleton className="size-36 rounded-full sm:size-44" />
          <div className="grid w-full max-w-md gap-3">
            <Skeleton className="h-9 w-64" />
            <Skeleton className="h-4 w-full" />
          </div>
        </div>
        <TitleGridSkeleton className="mt-12" count={6} />
      </div>
    );
  }
  if (person.isError) {
    // 404, or 400 for a malformed id (a mistyped or truncated link): nothing to retry.
    const notFound = isMissingResource(person.error);
    return (
      <div className={cn('pt-28', GUTTER)}>
        {notFound ? (
          <EmptyState
            size="lg"
            icon={<UserRound aria-hidden="true" />}
            title="We couldn’t find this person"
            description="None of their titles are available on this profile right now."
            action={
              <Button asChild>
                <Link href={isKidsProfile ? routes.kids : routes.browse}>Browse titles</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            size="lg"
            error={person.error}
            title="We couldn’t load this page"
            onRetry={() => void person.refetch()}
            retrying={person.isRefetching}
          />
        )}
      </div>
    );
  }

  const data = person.data;
  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60rem_20rem_at_20%_0%,rgb(76_141_255/0.18),transparent_70%),radial-gradient(40rem_18rem_at_90%_10%,rgb(155_107_255/0.14),transparent_70%)]"
      />
      <div className={cn('relative pt-24 lg:pt-32', GUTTER)}>
        <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-end sm:text-left">
          <Headshot
            imageKey={data.profileImage}
            name=""
            className="size-36 shrink-0 shadow-card sm:size-44"
            sizes="11rem"
          />
          <div className="grid max-w-2xl gap-3">
            <p className="text-xs font-semibold tracking-widest text-subtle uppercase">Cast &amp; crew</p>
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-5xl">
              {data.name}
            </h1>
            <p className="text-base leading-relaxed text-muted">{personSummary(data, brand)}</p>
          </div>
        </header>
        {data.titles.length > 0 && (
          <section aria-labelledby="known-for" className="mt-12 grid gap-4">
            <h2 id="known-for" className="font-display text-xl font-bold text-fg sm:text-2xl">
              Known for
            </h2>
            <TitleGrid id={`person:${data.id}`} items={data.titles} label={`Titles with ${data.name}`} />
          </section>
        )}
      </div>
    </div>
  );
}
