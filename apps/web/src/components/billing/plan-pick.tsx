'use client';

import { formatPrice, formatQuality, usePlans } from '@viaucloudy/app-core';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui';
import { routes } from '@/lib/routes';
import { screensLabel, trialLabel } from './plan-logic';

/**
 * "You picked Premium" on the sign-up page (`/signup?plan=premium`): reminds what was chosen and that checkout
 * follows the new account. Renders nothing for an unknown plan.
 */
export function PlanPickSummary({ slug }: { slug: string }) {
  const plans = usePlans();
  if (plans.isPending) return <Skeleton className="h-[4.5rem] w-full rounded-lg" />;
  const plan = plans.data?.find((p) => p.slug === slug);
  if (!plan) return null;
  const trial = trialLabel(plan);
  return (
    <div className="flex items-start gap-3 rounded-lg border border-primary/40 bg-primary/8 p-4 text-sm">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-fill text-on-primary">
        <Check className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-fg">
          {plan.name} plan · {formatPrice(plan, { intervalStyle: 'long' })}
        </p>
        <p className="mt-0.5 text-muted">
          {formatQuality(plan.maxQuality, 'long')}, {screensLabel(plan.maxStreams)}
          {trial ? `, ${trial}` : ''}. You can finish signing up for it right after creating your account.
        </p>
        <Link
          href={routes.plans}
          className="focus-ring mt-1 inline-block rounded-sm font-medium text-fg underline underline-offset-2"
        >
          Change plan
        </Link>
      </div>
    </div>
  );
}
