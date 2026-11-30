import type { Metadata } from 'next';
import { SignupForm } from '@/components/auth/signup-form';
import { PlanPickSummary } from '@/components/billing/plan-pick';
import { getServerBrandName } from '@/lib/brand-server';
import { firstParam, routes, safeNext, withParams, type PageSearchParams } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getServerBrandName();
  return {
    title: 'Create your account',
    description: `Create a ${brandName} account, pick a plan and start watching on every screen.`,
  };
}

const planSlug = (value: string | undefined) => (value && /^[a-z0-9-]{1,40}$/.test(value) ? value : null);

/**
 * `/signup?plan=premium` (a plan chosen on the pricing page) continues to that plan's checkout once the account
 * exists; `/signup?email=` pre-fills the address typed on the landing page.
 */
export default async function SignupPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const plan = planSlug(firstParam(params.plan));
  const explicitNext = safeNext(firstParam(params.next));
  const next = plan ? withParams(routes.plans, { plan, continue: '1', next: explicitNext }) : explicitNext;
  const email = firstParam(params.email)?.slice(0, 254) ?? null;
  return (
    <SignupForm next={next} initialEmail={email} aside={plan ? <PlanPickSummary slug={plan} /> : undefined} />
  );
}
