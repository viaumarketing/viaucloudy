import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Search' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Search'}
      description={
        'Search as you type with typo tolerance; titles, people and suggestions; popular searches when empty.'
      }
      apis={['GET /search?q= → useSearch(q, { debounceMs })']}
      className="pt-28 sm:pt-32"
    />
  );
}
