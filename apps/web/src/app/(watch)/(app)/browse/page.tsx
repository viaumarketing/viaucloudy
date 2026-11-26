import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Home' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Home'}
      description={
        'Billboard hero and rows: Continue Watching, Top 10, My List, New Releases, Because you watched…, Trending, collections and genres.'
      }
      apis={['GET /catalog/home → useHome()', 'GET /catalog/rows/{rowId} → useRow()']}
      className="pt-28 sm:pt-32"
    />
  );
}
