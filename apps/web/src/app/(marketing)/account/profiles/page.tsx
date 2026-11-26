import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Profiles' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Profiles & parental controls'}
      description={
        'Per-profile settings: maturity rating, profile lock (PIN), language, subtitles and autoplay preferences.'
      }
      apis={[
        'GET /profiles → useProfiles()',
        'PATCH /profiles/{id} → useUpdateProfile()',
        'PUT /profiles/{id}/pin → useSetProfilePin()',
      ]}
    />
  );
}
