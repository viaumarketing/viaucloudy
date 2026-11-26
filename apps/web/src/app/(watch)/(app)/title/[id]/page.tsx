import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Title' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Title details'}
      description={
        'Details page: backdrop, play / resume, My List and ratings, overview, cast, seasons and episodes, “More like this”.'
      }
      apis={[
        'GET /titles/{id} → useTitle()',
        'GET /titles/{id}/seasons/{n} → useSeason()',
        'GET /titles/{id}/similar → useSimilar()',
        'PUT /my-list/{id}, PUT /titles/{id}/rating',
      ]}
      className="pt-28 sm:pt-32"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
