import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Settings' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Settings'}
      description={
        'Server name, public URL, registration, TMDB / TheTVDB keys, Stripe keys, transcoding and playback settings.'
      }
      apis={[
        'GET /admin/settings → useAdminSettings()',
        'PATCH /admin/settings → useAdminUpdateSettings()',
        'GET /admin/metadata/status → useMetadataStatus()',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
