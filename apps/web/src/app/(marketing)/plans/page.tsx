import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PlansView } from '@/components/billing/plans-view';
import { getServerBrandName } from '@/lib/brand-server';
import { firstParam, isNotice, routes, safeNext, type PageSearchParams } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getServerBrandName();
  return {
    title: 'Plans & pricing',
    description: `Compare ${brandName} plans: screens at a time, profiles and picture quality.`,
  };
}

/** Plan slugs are lowercase letters, digits and dashes (contracts `PlanSlug`). */
const planSlug = (value: string | undefined) => (value && /^[a-z0-9-]{1,40}$/.test(value) ? value : null);

export default async function PlansPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  // Stripe Checkout's cancel URL is `/plans?checkout=canceled`.
  if (firstParam(params.checkout) === 'canceled') redirect(routes.checkoutCancel);
  const notice = firstParam(params.notice);
  return (
    <PlansView
      notice={isNotice(notice) ? notice : null}
      next={safeNext(firstParam(params.next))}
      preselect={planSlug(firstParam(params.plan))}
      autoContinue={firstParam(params.continue) === '1'}
    />
  );
}
