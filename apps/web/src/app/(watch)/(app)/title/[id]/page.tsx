import type { Metadata } from 'next';
import { TitleView } from '@/components/catalog/title-view';
import { firstParam } from '@/lib/routes';

export const metadata: Metadata = { title: 'Title' };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const season = Number.parseInt(firstParam(query.season) ?? '', 10);
  return (
    <TitleView key={id} id={id} initialSeason={Number.isFinite(season) && season >= 0 ? season : null} />
  );
}
