import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Shows' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Shows'}
      description={'The home layout filtered to TV shows, with a genre picker.'}
      apis={[
        "GET /catalog/home?type=shows → useHome('shows')",
        'GET /catalog/genres?type=shows → useGenres()',
      ]}
      className="pt-28 sm:pt-32"
    />
  );
}
