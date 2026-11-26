import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Account' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Your account'}
      description={
        'Membership overview: plan and next billing date, email and password, profiles, devices and sign-out everywhere.'
      }
      apis={[
        'GET /auth/me → useSession()',
        'PATCH /auth/account → useUpdateAccount()',
        'POST /auth/password/change → useChangePassword()',
      ]}
    />
  );
}
