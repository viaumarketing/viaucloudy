import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'My List' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'My List'}
      description={'Titles this profile saved, most recent first, with remove buttons.'}
      apis={['GET /my-list → useMyList()', 'DELETE /my-list/{titleId} → useRemoveFromMyList()']}
      className="pt-28 sm:pt-32"
    />
  );
}
