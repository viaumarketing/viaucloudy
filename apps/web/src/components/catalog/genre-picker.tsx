'use client';

import { useGenres } from '@viaucloudy/app-core';
import type { CatalogType } from '@viaucloudy/contracts';
import { useRouter } from 'next/navigation';
import { Select } from '@/components/ui';
import { routes, withParams } from '@/lib/routes';

/** "Genres" menu of the Shows / Movies pages and the genre page: opens /browse/genre/{slug}. */
export function GenrePicker({
  type,
  value,
  className,
}: {
  type: CatalogType;
  /** Current genre slug (genre page). */
  value?: string;
  className?: string;
}) {
  const genres = useGenres(type);
  const router = useRouter();
  const options = (genres.data ?? []).map((g) => ({ value: g.slug, label: g.name }));
  if (genres.isError || (genres.isSuccess && options.length === 0)) return null;
  return (
    <Select
      aria-label="Genres"
      placeholder="Genres"
      size="sm"
      disabled={!genres.data}
      options={options}
      value={value}
      onValueChange={(slug) =>
        router.push(withParams(routes.genre(slug), { type: type === 'all' ? null : type }))
      }
      className={className ?? 'w-44 border-white/40 bg-black/60 font-semibold data-[placeholder]:text-fg'}
    />
  );
}
