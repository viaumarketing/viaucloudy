import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Plans & pricing' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Plans & pricing'}
      description={
        'The packages you sell: price, screens, profiles, maximum quality, downloads and library access; synced to Stripe.'
      }
      apis={['GET /admin/plans → useAdminPlans()', 'POST / PATCH / DELETE /admin/plans']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
