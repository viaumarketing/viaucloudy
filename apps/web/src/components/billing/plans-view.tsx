'use client';

import { usePlans, useSession, useSubscription, useSystemInfo } from '@viaucloudy/app-core';
import type { BillingInterval, Plan } from '@viaucloudy/contracts';
import { CreditCard, Layers, RefreshCcw, ShieldCheck, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NoticeBanner } from '@/components/auth/notice-banner';
import { Alert, Button, EmptyState, ErrorState, useToast } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes, withParams, type Notice } from '@/lib/routes';
import { ChangePlanDialog } from './change-plan-dialog';
import { IntervalToggle } from './interval-toggle';
import { PlanCard, PlanCardSkeleton } from './plan-card';
import { PlanComparison } from './plan-comparison';
import {
  availableIntervals,
  defaultInterval,
  isFreePlan,
  liveSubscription,
  planAction,
  plansForInterval,
  yearlySavingsPercent,
  type PlanAction,
} from './plan-logic';
import { PaymentsUnavailableBanner, PlanNoticeDialog, type PlanNotice } from './plan-notices';
import { useBillingPortalFlow, useCheckoutFlow } from './use-checkout-flow';

export interface PlansViewProps {
  /** Why a guard sent the visitor here (`?notice=`). */
  notice?: Notice | null;
  /** Where to continue after a completed checkout (`?next=`, validated). */
  next?: string | null;
  /** Plan picked before signing up / on the landing page (`?plan=slug`). */
  preselect?: string | null;
  /** Coming back from sign-up with a plan: start its checkout right away (`?continue=1`). */
  autoContinue?: boolean;
}

/** The pricing page: plan cards with what "Choose" does for this visitor, the comparison table, and notices. */
export function PlansView({ notice = null, next = null, preselect = null, autoContinue = false }: PlansViewProps) {
  const session = useSession();
  const plans = usePlans();
  const system = useSystemInfo();
  const subscription = useSubscription();
  const brandName = useBrandName();
  const { info } = useToast();
  const checkout = useCheckoutFlow({ next });
  const portal = useBillingPortalFlow();
  const [interval, setChosenInterval] = useState<BillingInterval | null>(null);
  const [planNotice, setPlanNotice] = useState<PlanNotice | null>(null);
  const [changeTarget, setChangeTarget] = useState<Plan | null>(null);
  const continued = useRef(false);

  const all = plans.data ?? [];
  const selectedPlan = preselect ? (all.find((p) => p.slug === preselect) ?? null) : null;
  const intervals = availableIntervals(all);
  const activeInterval = interval ?? (selectedPlan && !isFreePlan(selectedPlan) ? selectedPlan.interval : defaultInterval(all));
  const shown = plansForInterval(all, activeInterval);

  const signedIn = session.isSignedIn;
  // `me` carries the subscription too: use it until (or if) the dedicated query answers.
  const currentSubscription = subscription.data !== undefined ? subscription.data : (session.me?.subscription ?? null);
  const ready = !session.isLoading && (!signedIn || (!subscription.isPending && !system.isPending));
  const billingEnabled = system.data?.billing.enabled ?? false;
  const live = liveSubscription(currentSubscription);

  const actionFor = (plan: Plan): PlanAction | null =>
    ready
      ? planAction(plan, {
          signedIn,
          isRestrictedProfile: session.isRestrictedProfile,
          subscription: currentSubscription,
          billingEnabled,
        })
      : null;

  const run = (plan: Plan, action: PlanAction) => {
    switch (action.kind) {
      case 'checkout':
      case 'activate_free':
        return checkout.start(plan);
      case 'payments_unavailable':
      case 'contact_operator':
        return setPlanNotice({ kind: action.kind, plan });
      case 'cancel_first':
        return setPlanNotice({ kind: 'cancel_first', plan, reason: action.reason });
      case 'change':
        return setChangeTarget(plan);
      case 'manage_billing':
        return portal.open();
      case 'current':
        return info(`${plan.name} is already your plan`, 'Manage it from your account page.');
      default:
        return undefined;
    }
  };

  // Back from sign-up with a plan in mind: carry on with it once. `continue` leaves the URL synchronously, before
  // checkout can send the browser to Stripe: otherwise Back from Stripe's page lands on `?continue=1` again, which
  // would start a new checkout and send the customer straight back to Stripe (a loop they cannot leave).
  useEffect(() => {
    if (!autoContinue || continued.current || !ready || !signedIn || !plans.isSuccess) return;
    continued.current = true;
    dropContinueParam(withParams(routes.plans, { plan: preselect, next }));
    const plan = selectedPlan;
    const action = plan ? actionFor(plan) : null;
    if (plan && action) run(plan, action);
    // `run` / `actionFor` are recreated every render; this runs once when everything it needs has loaded.
  }, [autoContinue, ready, signedIn, plans.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps

  const busyPlanId = checkout.pendingPlanId;
  const paidPlans = all.some((p) => !isFreePlan(p));

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <header className="mx-auto flex max-w-3xl flex-col items-center text-center">
        <p className="mb-3 text-sm font-semibold tracking-wide text-primary-hover uppercase">Plans &amp; pricing</p>
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-balance text-fg sm:text-5xl">
          Choose the plan that fits your home
        </h1>
        <p className="mt-4 max-w-2xl text-base text-pretty text-muted sm:text-lg">
          Every plan includes the whole library, every device and profiles for the family. Pick your picture
          quality and how many screens can watch at once.
        </p>
      </header>

      <div className="mx-auto mt-8 grid max-w-3xl gap-3 empty:hidden">
        <NoticeBanner notice={notice} />
        {signedIn && session.isRestrictedProfile && (
          <Alert
            variant="info"
            title="Plans are managed from a grown-up profile"
            action={
              <Button asChild size="sm" variant="secondary">
                <Link href={withParams(routes.profiles, { next: routes.plans })}>
                  <UserRound aria-hidden="true" />
                  Switch profile
                </Link>
              </Button>
            }
          >
            Ask a grown-up to change the plan, or switch to their profile.
          </Alert>
        )}
        {system.isSuccess && !billingEnabled && paidPlans && (!signedIn || !session.isRestrictedProfile) && (
          <PaymentsUnavailableBanner hasFreePlan={all.some(isFreePlan)} />
        )}
      </div>

      {intervals.length > 1 && (
        <div className="mt-10 flex justify-center">
          <IntervalToggle
            intervals={intervals}
            value={activeInterval}
            onChange={setChosenInterval}
            savingsPercent={yearlySavingsPercent(all)}
          />
        </div>
      )}

      <div className="mt-12">
        {plans.isPending ? (
          <PlanGrid count={3}>
            {Array.from({ length: 3 }, (_, i) => (
              <li key={i}>
                <PlanCardSkeleton />
              </li>
            ))}
          </PlanGrid>
        ) : plans.isError ? (
          <ErrorState
            error={plans.error}
            title="We couldn’t load the plans"
            onRetry={() => void plans.refetch()}
            retrying={plans.isFetching}
          />
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<Layers aria-hidden="true" />}
            title="No plans on offer right now"
            description={`${brandName} isn’t selling new plans at the moment. Check back soon, or get in touch with the people who run it.`}
          />
        ) : (
          <PlanGrid count={shown.length}>
            {shown.map((plan) => (
              <li key={plan.id}>
                <PlanCard
                  plan={plan}
                  action={actionFor(plan)}
                  pending={busyPlanId === plan.id || (portal.pending && actionFor(plan)?.kind === 'manage_billing')}
                  busy={!!busyPlanId || portal.pending}
                  selected={plan.slug === preselect}
                  onAction={run}
                  returnTo={withParams(routes.plans, { plan: preselect, next })}
                />
              </li>
            ))}
          </PlanGrid>
        )}
      </div>

      {shown.length > 0 && (
        <section aria-labelledby="compare-title" className="mt-20">
          <h2
            id="compare-title"
            className="mb-6 text-center font-display text-2xl font-extrabold tracking-tight text-fg sm:text-3xl"
          >
            Compare plans
          </h2>
          <PlanComparison plans={shown} currentPlanId={live?.plan.id ?? null} />
        </section>
      )}

      <ul
        className={cn(
          'mx-auto mt-16 grid gap-6',
          billingEnabled ? 'max-w-5xl sm:grid-cols-3' : 'max-w-3xl sm:grid-cols-2',
        )}
      >
        <Assurance icon={<RefreshCcw aria-hidden="true" />} title="Change anytime">
          Move to another plan from your account whenever your household changes.
        </Assurance>
        {/* Online cancellation needs online payments: without them the operator adds and ends plans by hand. */}
        {billingEnabled && (
          <Assurance icon={<ShieldCheck aria-hidden="true" />} title="No commitment">
            Cancel online and keep watching until the end of the period you paid for.
          </Assurance>
        )}
        <Assurance icon={<CreditCard aria-hidden="true" />} title="Questions about billing?">
          Read the <Link href={`${routes.help}#billing`}>billing answers</Link> in our help centre.
        </Assurance>
      </ul>

      <PlanNoticeDialog
        notice={planNotice}
        current={live}
        onOpenChange={(open) => !open && setPlanNotice(null)}
      />
      <ChangePlanDialog
        subscription={live}
        target={changeTarget}
        onOpenChange={(open) => !open && setChangeTarget(null)}
      />
    </div>
  );
}

/**
 * Replaces the current history entry with `url` right away (Next's router syncs with `history.replaceState`); a
 * `router.replace` would only land after the navigation transition, possibly after the page has already left.
 */
export function dropContinueParam(url: string) {
  try {
    window.history.replaceState(window.history.state, '', url);
  } catch {
    // History unavailable (sandboxed frame): the `continued` guard still prevents a second run in this tab.
  }
}

function PlanGrid({ count, children }: { count: number; children: ReactNode }) {
  return (
    <ul
      className={cn(
        'mx-auto grid gap-6 pt-3',
        count === 1 && 'max-w-md',
        count === 2 && 'max-w-4xl md:grid-cols-2',
        count === 3 && 'md:grid-cols-2 lg:grid-cols-3',
        count >= 4 && 'md:grid-cols-2 xl:grid-cols-4',
      )}
    >
      {children}
    </ul>
  );
}

function Assurance({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/6 text-primary ring-1 ring-border [&_svg]:size-5">
        {icon}
      </span>
      <div>
        <h3 className="font-semibold text-fg">{title}</h3>
        <p className="mt-1 text-sm leading-6 text-muted [&_a]:font-medium [&_a]:text-fg [&_a]:underline [&_a]:underline-offset-2">
          {children}
        </p>
      </div>
    </li>
  );
}
