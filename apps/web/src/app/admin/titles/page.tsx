import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Titles' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Titles'}
      description={
        'Every title with its metadata status; filter by library, type and status; search by name or provider id.'
      }
      apis={['GET /admin/titles → useAdminTitles()']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
