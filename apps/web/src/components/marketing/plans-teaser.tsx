'use client';

import { formatMoney, formatPrice, formatQuality, usePlans } from '@viaucloudy/app-core';
import type { Plan } from '@viaucloudy/contracts';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { cheapestPaidPlan, isFreePlan, profilesLabel, screensLabel } from '@/components/billing/plan-logic';
import { Badge, Button, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes, withParams } from '@/lib/routes';

/** "Plans from $7.99/mo" from the live plan list (null while loading / without paid plans). */
export function startingPriceLabel(plans: readonly Plan[] | undefined): string | null {
  const cheapest = plans ? cheapestPaidPlan(plans) : null;
  return cheapest ? formatPrice(cheapest) : null;
}

/** Landing page plan overview: one compact card per plan, then on to the full comparison on /plans. */
export function PlansTeaser() {
  const plans = usePlans();
  const list = plans.data ?? [];
  if (plans.isError || (plans.isSuccess && list.length === 0)) {
    // Nothing to tease: keep the page useful with a plain link.
    return (
      <div className="flex justify-center">
        <Button asChild size="lg" variant="secondary">
          <Link href={routes.plans}>
            See plans and pricing
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-8">
      <ul
        className={cn(
          'mx-auto grid w-full gap-4 sm:grid-cols-2',
          list.length >= 3 || plans.isPending ? 'lg:grid-cols-3' : 'max-w-3xl',
        )}
      >
        {plans.isPending
          ? Array.from({ length: 3 }, (_, i) => (
              <li key={i} className="grid gap-4 rounded-2xl border border-border bg-surface/60 p-6">
                <Skeleton className="h-6 w-24" />
                <Skeleton className="h-9 w-32" />
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-3/5" />
              </li>
            ))
          : list.slice(0, 4).map((plan) => <TeaserCard key={plan.id} plan={plan} />)}
      </ul>
      <div className="flex flex-col items-center gap-2 text-center">
        <Button asChild size="lg" variant="secondary">
          <Link href={routes.plans}>
            Compare all plans
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        <p className="text-sm text-subtle">Prices include everything in the plan. Change or cancel whenever you like.</p>
      </div>
    </div>
  );
}

function TeaserCard({ plan }: { plan: Plan }) {
  const free = isFreePlan(plan);
  return (
    <li className="relative">
      <Link
        href={withParams(routes.plans, { plan: plan.slug })}
        className={cn(
          'focus-ring group flex h-full flex-col gap-4 rounded-2xl border bg-surface/70 p-6 backdrop-blur transition-[border-color,transform,background-color] duration-200 hover:-translate-y-0.5 hover:bg-surface',
          plan.isFeatured ? 'border-primary/55 shadow-glow' : 'border-border hover:border-border-strong',
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-xl font-bold text-fg">{plan.name}</h3>
          {plan.isFeatured ? (
            <Badge variant="brand" size="sm">
              <Sparkles aria-hidden="true" /> Most popular
            </Badge>
          ) : (
            <Badge variant="outline" size="sm">
              {formatQuality(plan.maxQuality)}
            </Badge>
          )}
        </div>
        <p className="flex items-baseline gap-1">
          <span className="font-display text-3xl font-extrabold tracking-tight text-fg tabular-nums">
            {free ? 'Free' : formatMoney(plan.priceCents, plan.currency)}
          </span>
          {!free && <span className="text-sm text-muted">/ {plan.interval}</span>}
        </p>
        <ul className="grid gap-2 text-sm text-muted">
          {[screensLabel(plan.maxStreams), formatQuality(plan.maxQuality, 'long'), profilesLabel(plan.maxProfiles)].map(
            (line) => (
              <li key={line} className="flex gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                {line}
              </li>
            ),
          )}
        </ul>
        <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-semibold text-primary-hover">
          See {plan.name}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </Link>
    </li>
  );
}
