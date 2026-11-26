import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Movies' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Movies'}
      description={'The home layout filtered to movies, with a genre picker.'}
      apis={[
        "GET /catalog/home?type=movies → useHome('movies')",
        'GET /catalog/genres?type=movies → useGenres()',
      ]}
      className="pt-28 sm:pt-32"
    />
  );
}
