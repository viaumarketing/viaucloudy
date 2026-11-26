import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Welcome aboard' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'You’re subscribed'}
      description={
        'Confirms a completed Stripe Checkout, refreshes the session’s entitlements and sends the member on to choose a profile.'
      }
      apis={['GET /billing/subscription → useSubscription()', 'session.refreshMe()']}
    />
  );
}
