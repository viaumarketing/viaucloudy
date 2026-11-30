import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TitlesView } from '@/components/admin/titles/titles-view';

export const metadata: Metadata = { title: 'Titles' };

export default function Page() {
  // The filters live in the URL (useSearchParams), which needs a Suspense boundary when prerendered.
  return (
    <Suspense>
      <TitlesView />
    </Suspense>
  );
}
