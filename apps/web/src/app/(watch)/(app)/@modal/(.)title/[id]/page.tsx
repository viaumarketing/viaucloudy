import { TitleModal } from '@/components/catalog/title-modal';
import { firstParam } from '@/lib/routes';

/** /title/{id} opened from a browse page: details in a modal over it (a refresh shows the full page). */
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
    <TitleModal key={id} id={id} initialSeason={Number.isFinite(season) && season >= 0 ? season : null} />
  );
}
