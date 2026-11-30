import type { Metadata } from 'next';
import { parseCatalogType, parseSort } from '@/components/catalog/browse-params';
import { GenreView } from '@/components/catalog/genre-view';
import { firstParam } from '@/lib/routes';

export const metadata: Metadata = { title: 'Genre' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return (
    <GenreView
      key={id}
      slug={decodeURIComponent(id).toLowerCase()}
      type={parseCatalogType(firstParam(query.type))}
      sort={parseSort(firstParam(query.sort))}
    />
  );
}
