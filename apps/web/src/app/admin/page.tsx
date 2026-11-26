import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Dashboard' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Dashboard'}
      description={
        'Server at a glance: members and subscriptions, revenue (MRR), library size, active streams, plays and top titles.'
      }
      apis={['GET /admin/stats → useAdminStats()']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
