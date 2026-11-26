import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'New & Popular' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'New & Popular'}
      description={'What just arrived, episodes coming this week, and the Top 10 movies and shows.'}
      apis={['GET /catalog/new-and-popular → useNewAndPopular()']}
      className="pt-28 sm:pt-32"
    />
  );
}
