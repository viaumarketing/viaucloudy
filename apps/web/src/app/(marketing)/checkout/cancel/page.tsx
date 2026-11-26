import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Checkout cancelled' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Checkout cancelled'}
      description={
        'Shown when the member leaves Stripe Checkout without paying: nothing was charged; offers to pick a plan again.'
      }
      apis={['GET /plans → usePlans()']}
    />
  );
}
