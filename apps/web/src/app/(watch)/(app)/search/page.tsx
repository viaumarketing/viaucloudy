import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SearchView } from '@/components/catalog/search-view';

export const metadata: Metadata = { title: 'Search' };

export default function Page() {
  // useSearchParams (the `?q=` sync) needs a Suspense boundary when the route is prerendered.
  return (
    <Suspense>
      <SearchView />
    </Suspense>
  );
}
