import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Collections' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Collections'}
      description={'Curated rows for the home page: name, description, order and the titles in them.'}
      apis={['GET /admin/collections → useAdminCollections()', 'POST / PATCH / DELETE /admin/collections']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
