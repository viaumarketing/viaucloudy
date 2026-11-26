import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Library' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PlaceholderPage
      title={'Library'}
      description={
        'One library: settings, scan history, unmatched and missing files, manual match and ignore.'
      }
      apis={[
        'GET /admin/libraries/{id} → useLibrary()',
        'PATCH /admin/libraries/{id} → useUpdateLibrary()',
        'GET /admin/media-files → useMediaFiles()',
        'POST /admin/media-files/{id}/assign | /ignore',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    >
      <p className="text-sm text-subtle">
        id: <code className="font-mono text-muted">{id}</code>
      </p>
    </PlaceholderPage>
  );
}
