import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Help' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Help centre'}
      description={
        'Answers about plans and billing, profiles and PINs, supported devices, signing in on a TV and playback problems.'
      }
      apis={['GET /system/info → useSystemInfo() (activation URL, billing availability)']}
    />
  );
}
