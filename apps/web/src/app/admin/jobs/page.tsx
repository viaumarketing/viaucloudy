import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Jobs' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Jobs'}
      description={
        'Background job queues (scans, metadata refresh, billing reconcile): queued, running, failed and last completed.'
      }
      apis={['GET /admin/jobs → useAdminJobs()']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
