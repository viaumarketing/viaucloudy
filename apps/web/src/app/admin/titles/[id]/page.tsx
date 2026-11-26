import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Title' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Edit title'}
      description={
        'Fix metadata: title, overview, rating, genres, hide / lock; re-match with TMDB / TheTVDB; episode intro and credits markers.'
      }
      apis={[
        'GET /admin/titles/{id} → useAdminTitle()',
        'PATCH /admin/titles/{id} → useAdminUpdateTitle()',
        'GET /admin/titles/{id}/match-candidates → useMatchCandidates()',
        'POST /admin/titles/{id}/match | /refresh',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
