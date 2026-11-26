import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Genre' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Genre'}
      description={
        'All titles in one genre as a poster grid with sorting (recently added, A–Z, year, popularity).'
      }
      apis={['GET /catalog/browse?genre=… → useBrowse()', 'GET /catalog/genres → useGenres()']}
      className="pt-28 sm:pt-32"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
