import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Users' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Users'}
      description={
        'Members with plan, status, profiles and devices; create accounts and grant free or manual subscriptions.'
      }
      apis={['GET /admin/users → useAdminUsers()', 'POST /admin/users → useAdminCreateUser()']}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
