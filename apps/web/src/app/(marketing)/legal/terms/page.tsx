import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Terms of use' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Terms of use'}
      description={
        'The service terms set by the operator of this ViauCloudy server (subscriptions, acceptable use, cancellation).'
      }
    />
  );
}
