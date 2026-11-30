'use client';

import { formatMoney, formatQuality } from '@viaucloudy/app-core';
import type { Plan } from '@viaucloudy/contracts';
import { Check, Gauge, MonitorPlay, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, Button, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes, withParams } from '@/lib/routes';
import {
  isFreePlan,
  monthlyEquivalentLabel,
  planActionLabel,
  profilesLabel,
  screensLabel,
  trialLabel,
  type PlanAction,
} from './plan-logic';

export interface PlanCardProps {
  plan: Plan;
  /** What the main button does; `null` while the account's subscription is loading. */
  action: PlanAction | null;
  /** This plan's checkout / change is starting. */
  pending?: boolean;
  /** Another plan's action is running: hold off. */
  busy?: boolean;
  /** Picked before signing up (`/plans?plan=slug`). */
  selected?: boolean;
  onAction: (plan: Plan, action: PlanAction) => void;
  /** Path to come back to after switching profile. */
  returnTo?: string;
  headingLevel?: 'h2' | 'h3';
}

/** One package on the pricing page: price, the essentials, the operator's feature list, and its action. */
export function PlanCard({
  plan,
  action,
  pending = false,
  busy = false,
  selected = false,
  onAction,
  returnTo = routes.plans,
  headingLevel: Heading = 'h2',
}: PlanCardProps) {
  const current = action?.kind === 'current';
  const free = isFreePlan(plan);
  const equivalent = monthlyEquivalentLabel(plan);
  const trial = trialLabel(plan);
  const nameId = `plan-${plan.id}-name`;

  return (
    <article
      aria-labelledby={nameId}
      data-plan={plan.slug}
      className={cn(
        'relative flex h-full flex-col rounded-2xl border bg-surface/75 p-6 backdrop-blur-xl transition-[border-color,box-shadow] duration-200 sm:p-7',
        plan.isFeatured ? 'border-primary/55 shadow-glow' : 'border-border',
        current && 'border-success/50',
        selected && !current && 'ring-2 ring-highlight/80 ring-offset-2 ring-offset-bg',
      )}
    >
      {(plan.isFeatured || current || selected) && (
        <div className="absolute -top-3 left-6 flex gap-2">
          {current ? (
            <Badge variant="success" className="bg-success text-bg">
              <Check aria-hidden="true" /> Your plan
            </Badge>
          ) : selected ? (
            <Badge variant="highlight">Your pick</Badge>
          ) : null}
          {plan.isFeatured && !current && (
            <Badge variant="brand">
              <Sparkles aria-hidden="true" /> Most popular
            </Badge>
          )}
        </div>
      )}

      <div className="flex items-start justify-between gap-3">
        <Heading id={nameId} className="font-display text-2xl font-extrabold tracking-tight text-fg">
          {plan.name}
        </Heading>
        <Badge variant="outline" className="mt-1 text-fg">
          {formatQuality(plan.maxQuality)}
        </Badge>
      </div>
      {plan.description && <p className="mt-2 text-sm text-muted">{plan.description}</p>}

      <div className="mt-5">
        <p className="flex items-baseline gap-1.5">
          <span className="font-display text-4xl font-extrabold tracking-tight text-fg tabular-nums">
            {free ? 'Free' : formatMoney(plan.priceCents, plan.currency)}
          </span>
          {!free && <span className="text-sm font-medium text-muted">/ {plan.interval}</span>}
        </p>
        <p className="mt-1 min-h-5 text-xs text-subtle">
          {equivalent
            ? `${equivalent}, billed once a year`
            : free
              ? 'No card needed'
              : `Billed every ${plan.interval}`}
        </p>
        {trial && (
          <Badge variant="info" className="mt-3">
            {trial} for new members
          </Badge>
        )}
      </div>

      <dl className="mt-6 grid grid-cols-3 gap-2 text-center">
        <Fact icon={<MonitorPlay aria-hidden="true" />} label="Screens" value={String(plan.maxStreams)} />
        <Fact icon={<Users aria-hidden="true" />} label="Profiles" value={String(plan.maxProfiles)} />
        <Fact
          icon={<Gauge aria-hidden="true" />}
          label="Resolution"
          value={plan.maxQuality === '2160p' ? '4K' : plan.maxQuality}
          srValue={formatQuality(plan.maxQuality, 'long')}
        />
      </dl>

      <ul className="mt-6 grid flex-1 content-start gap-2.5 text-sm text-muted">
        {(plan.features.length
          ? plan.features
          : [screensLabel(plan.maxStreams), profilesLabel(plan.maxProfiles), formatQuality(plan.maxQuality, 'long')]
        ).map((feature) => (
          <li key={feature} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <div className="mt-7">
        <PlanCardAction
          plan={plan}
          action={action}
          pending={pending}
          busy={busy}
          onAction={onAction}
          returnTo={returnTo}
        />
      </div>
    </article>
  );
}

function Fact({
  icon,
  label,
  value,
  srValue,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  srValue?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-1 rounded-xl bg-white/[0.04] px-2 py-3 ring-1 ring-border">
      <dt className="order-2 text-[0.6875rem] font-medium tracking-wide text-subtle uppercase">{label}</dt>
      <dd className="order-1 flex flex-col items-center gap-1 font-display text-lg leading-none font-bold text-fg">
        <span className="text-muted [&_svg]:size-4">{icon}</span>
        <span aria-hidden={srValue ? true : undefined}>{value}</span>
        {srValue && <span className="sr-only">{srValue}</span>}
      </dd>
    </div>
  );
}

function PlanCardAction({
  plan,
  action,
  pending,
  busy,
  onAction,
  returnTo,
}: Required<Pick<PlanCardProps, 'plan' | 'pending' | 'busy' | 'onAction' | 'returnTo'>> & {
  action: PlanAction | null;
}) {
  const variant = plan.isFeatured ? 'primary' : 'secondary';
  if (!action) return <Skeleton className="h-12 w-full rounded-lg" />;
  const label = planActionLabel(plan, action);
  switch (action.kind) {
    case 'signup':
      return (
        <Button asChild size="lg" fullWidth variant={variant}>
          <Link href={action.href}>{label}</Link>
        </Button>
      );
    case 'switch_profile':
      return (
        <Button asChild size="lg" fullWidth variant="outline">
          <Link href={withParams(routes.profiles, { next: returnTo })}>{label}</Link>
        </Button>
      );
    case 'current':
      return (
        <Button asChild size="lg" fullWidth variant="outline">
          <Link href={`${routes.account}#membership`}>Manage your plan</Link>
        </Button>
      );
    case 'after_trial':
      return (
        <Button size="lg" fullWidth variant="outline" disabled title="You can change your plan once your free trial has ended.">
          {label}
        </Button>
      );
    default:
      return (
        <Button
          size="lg"
          fullWidth
          variant={variant}
          loading={pending}
          disabled={busy && !pending}
          onClick={() => onAction(plan, action)}
        >
          {label}
        </Button>
      );
  }
}

/** Placeholder while plans load. */
export function PlanCardSkeleton() {
  return (
    <div className="flex h-full flex-col gap-5 rounded-2xl border border-border bg-surface/60 p-6 sm:p-7">
      <Skeleton className="h-7 w-28" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-10 w-36" />
      <div className="grid grid-cols-3 gap-2">
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
      <div className="grid gap-2.5">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <Skeleton className="mt-auto h-12 w-full rounded-lg" />
    </div>
  );
}
