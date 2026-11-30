import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountOverview } from '@/components/account/account-overview';
import { firstParam, routes, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Account', robots: { index: false } };

export default async function AccountPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  // Stripe Checkout returns to `/account?checkout=success`, a free plan to `/account?subscribed=1`: confirm the
  // subscription first, then continue to the profiles.
  if (firstParam(params.checkout) === 'success' || firstParam(params.subscribed) === '1') {
    redirect(routes.checkoutSuccess);
  }
  return <AccountOverview />;
}
