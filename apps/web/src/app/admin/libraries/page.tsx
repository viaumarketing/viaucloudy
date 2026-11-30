import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LibrariesView } from '@/components/admin/libraries/libraries-view';

export const metadata: Metadata = { title: 'Libraries' };

export default function Page() {
  // useSearchParams (`?add=1`) needs a Suspense boundary when the route is prerendered.
  return (
    <Suspense>
      <LibrariesView />
    </Suspense>
  );
}
