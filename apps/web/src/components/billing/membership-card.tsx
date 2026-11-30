'use client';

import {
  formatDate,
  formatMoney,
  formatPrice,
  formatQuality,
  formatSubscriptionStatus,
  useCancelSubscription,
  useResumeSubscription,
  useSession,
  useSubscription,
  useSystemInfo,
} from '@viaucloudy/app-core';
import type { SubscriptionSummary } from '@viaucloudy/contracts';
import { CreditCard, Gift, MonitorPlay, Sparkles, UserRound, Users } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  Skeleton,
  useToast,
  type BadgeVariant,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes, withParams } from '@/lib/routes';
import { ChoosePlanDialog } from './choose-plan-dialog';
import { isFreePlan, liveSubscription, planChangeBlock } from './plan-logic';
import { useOperatorContact } from './plan-notices';
import { useBillingPortalFlow } from './use-checkout-flow';

/** Badge colour for a subscription state (cancellation pending reads as a warning). */
export function statusBadge(sub: SubscriptionSummary): { label: string; variant: BadgeVariant } {
  if (sub.cancelAtPeriodEnd && liveSubscription(sub)) return { label: 'Ending', variant: 'warning' };
  switch (sub.status) {
    case 'active':
      return { label: formatSubscriptionStatus(sub.status), variant: 'success' };
    case 'trialing':
      return { label: formatSubscriptionStatus(sub.status), variant: 'info' };
    case 'past_due':
    case 'incomplete':
    case 'unpaid':
      return { label: formatSubscriptionStatus(sub.status), variant: 'danger' };
    default:
      return { label: formatSubscriptionStatus(sub.status), variant: 'neutral' };
  }
}

/** One line about what happens next with this subscription (renewal, trial end, end date). */
export function renewalSummary(sub: SubscriptionSummary): string | null {
  const end = sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : null;
  if (sub.provider === 'free') return 'Free plan — there is nothing to pay.';
  if (sub.provider === 'manual') {
    return end ? `Included until ${end}.` : 'Included with no end date — nothing to pay.';
  }
  if (sub.cancelAtPeriodEnd) return end ? `Cancelled — you can keep watching until ${end}.` : 'Cancelled at the end of this period.';
  // A payment is an amount ("$13.99"), not a price with its interval ("$13.99/mo").
  const amount = formatMoney(sub.plan.priceCents, sub.plan.currency);
  if (sub.status === 'trialing') {
    const trialEnd = sub.trialEnd ? formatDate(sub.trialEnd) : end;
    return trialEnd ? `Free trial until ${trialEnd}. Your first payment of ${amount} is due then.` : 'Free trial.';
  }
  if (sub.status === 'past_due') {
    return 'Your plan keeps working while we try the payment again.';
  }
  if (sub.status === 'active') return end ? `Next payment of ${amount} on ${end}.` : null;
  return null;
}

const CARD = 'rounded-2xl border border-border bg-surface/80 p-6 shadow-card backdrop-blur-xl sm:p-7';

/** The account's membership: plan, price, status and next billing date, with change / cancel / resume / billing. */
export function MembershipCard({ id = 'membership' }: { id?: string }) {
  const session = useSession();
  const subscription = useSubscription();
  const titleId = `${id}-title`;

  return (
    <section id={id} aria-labelledby={titleId} className={`${CARD} scroll-mt-24`}>
      <h2 id={titleId} className="text-xs font-semibold tracking-wide text-subtle uppercase">
        Membership
      </h2>
      <div className="mt-4">
        {subscription.isPending ? (
          <div className="grid gap-4" aria-busy="true">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-72 max-w-full" />
            <div className="grid gap-2 sm:grid-cols-3 sm:gap-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-12 rounded-xl sm:h-16" />
              ))}
            </div>
          </div>
        ) : subscription.isError ? (
          <ErrorState
            size="sm"
            error={subscription.error}
            title="We couldn’t load your membership"
            onRetry={() => void subscription.refetch()}
            retrying={subscription.isFetching}
          />
        ) : subscription.data && liveSubscription(subscription.data) ? (
          <LiveMembership subscription={subscription.data} restricted={session.isRestrictedProfile} />
        ) : (
          <NoMembership
            subscription={subscription.data ?? null}
            staff={session.isStaff}
            restricted={session.isRestrictedProfile}
          />
        )}
      </div>
    </section>
  );
}

function LiveMembership({ subscription: sub, restricted }: { subscription: SubscriptionSummary; restricted: boolean }) {
  const { plan } = sub;
  const badge = statusBadge(sub);
  const renewal = renewalSummary(sub);
  const price =
    sub.provider === 'manual' ? 'Complimentary' : isFreePlan(plan) ? 'Free' : formatPrice(plan, { intervalStyle: 'long' });
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-display text-3xl font-extrabold tracking-tight text-fg">{plan.name}</p>
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </div>
          <p className="mt-1 text-base font-semibold text-fg tabular-nums">{price}</p>
          {renewal && <p className="mt-2 max-w-xl text-sm text-muted">{renewal}</p>}
        </div>
        {sub.provider === 'manual' && (
          <span className="flex items-center gap-2 rounded-full bg-white/6 px-3 py-1.5 text-xs font-medium text-muted ring-1 ring-border">
            <Gift className="size-4 text-highlight" aria-hidden="true" />
            Gift from the operator
          </span>
        )}
      </div>

      {/* One row per fact on phones (three facts would leave a 2-column grid with an empty cell), three tiles above. */}
      <dl className="grid gap-2 sm:grid-cols-3 sm:gap-3">
        <Fact icon={<MonitorPlay aria-hidden="true" />} label="Screens at a time" value={String(plan.maxStreams)} />
        <Fact icon={<Sparkles aria-hidden="true" />} label="Best quality" value={formatQuality(plan.maxQuality)} />
        <Fact icon={<Users aria-hidden="true" />} label="Profiles" value={String(plan.maxProfiles)} />
      </dl>

      {restricted ? <RestrictedBillingNotice /> : <MembershipActions subscription={sub} />}
    </div>
  );
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-border sm:flex-col sm:items-start sm:justify-start sm:gap-1 sm:p-3">
      <dt className="flex items-center gap-1.5 text-xs text-subtle [&_svg]:size-3.5">
        {icon}
        {label}
      </dt>
      <dd className="font-display text-base font-bold text-fg sm:text-lg">{value}</dd>
    </div>
  );
}

/** Restricted profiles (kids, or below 18+) can see the plan but not change it (the API answers 403). */
function RestrictedBillingNotice() {
  return (
    <Alert
      variant="info"
      title="Plan changes need a grown-up"
      action={
        <Button asChild size="sm" variant="secondary">
          <Link href={withParams(routes.profiles, { next: routes.account })}>
            <UserRound aria-hidden="true" />
            Switch profile
          </Link>
        </Button>
      }
    >
      Changing, cancelling or paying for the plan is done from a grown-up’s profile.
    </Alert>
  );
}

const CANCEL_ERRORS = {
  forbidden: 'Managing the plan is not available on a restricted profile. Switch to another profile first.',
  not_found: 'There is no plan to cancel on this account any more.',
  billing_not_configured: 'Online payments are switched off on this server right now. Contact the operator to cancel.',
};

function MembershipActions({ subscription: sub }: { subscription: SubscriptionSummary }) {
  const system = useSystemInfo();
  const portal = useBillingPortalFlow();
  const cancel = useCancelSubscription();
  const resume = useResumeSubscription();
  const { success, error: toastError } = useToast();
  const [choosing, setChoosing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { displayName, email } = useOperatorContact();
  const stripe = sub.provider === 'stripe';
  const billingEnabled = system.data?.billing.enabled ?? false;
  const end = sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : null;
  // A trial keeps its plan until it ends, and a past-due plan is settled before it changes (the API answers 409).
  const changeBlock = planChangeBlock(sub);

  const doCancel = () =>
    cancel.mutate(undefined, {
      onSuccess: (summary) => {
        setConfirmCancel(false);
        success(
          stripe ? 'Your plan is cancelled' : 'Your plan has ended',
          stripe && summary.currentPeriodEnd
            ? `You can keep watching until ${formatDate(summary.currentPeriodEnd)}.`
            : 'You can choose a plan again at any time.',
        );
      },
      onError: (error) => toastError('Your plan wasn’t cancelled', describeError(error, CANCEL_ERRORS).message),
    });

  const doResume = () =>
    resume.mutate(undefined, {
      onSuccess: () => success('Welcome back', `Your ${sub.plan.name} plan continues as before.`),
      onError: (error) => toastError('Your plan wasn’t resumed', describeError(error, CANCEL_ERRORS).message),
    });

  return (
    <div className="grid gap-4">
      {sub.status === 'past_due' && (
        <Alert variant="danger" title="We couldn’t take your last payment">
          {billingEnabled
            ? 'Update your payment method under Manage billing so your plan doesn’t stop.'
            : 'Contact the people who run this service to sort out the payment so your plan doesn’t stop.'}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {sub.cancelAtPeriodEnd && stripe ? (
          <Button onClick={doResume} loading={resume.isPending}>
            Keep my plan
          </Button>
        ) : (
          <Button
            onClick={() => setChoosing(true)}
            disabled={changeBlock !== null}
            aria-describedby={changeBlock ? 'membership-change-blocked' : undefined}
          >
            Change plan
          </Button>
        )}
        {stripe && billingEnabled && (
          <Button variant="secondary" onClick={portal.open} loading={portal.pending} leftIcon={<CreditCard aria-hidden="true" />}>
            Manage billing
          </Button>
        )}
        {!sub.cancelAtPeriodEnd && (
          <Button variant="ghost" onClick={() => setConfirmCancel(true)}>
            Cancel plan
          </Button>
        )}
      </div>
      {changeBlock && !sub.cancelAtPeriodEnd && (
        <p id="membership-change-blocked" className="text-sm text-muted">
          {changeBlock === 'trialing'
            ? 'Changing your plan is available once your free trial ends.'
            : 'You can change your plan once the missed payment has gone through.'}
        </p>
      )}
      {sub.provider === 'manual' && (
        <p className="text-sm text-muted">
          {displayName.charAt(0).toUpperCase() + displayName.slice(1)} set this plan up for you.{' '}
          {email ? (
            <>
              To change it, email them at{' '}
              <a href={`mailto:${email}?subject=${encodeURIComponent('My plan')}`} className="font-medium [overflow-wrap:anywhere] text-fg underline underline-offset-2">
                {email}
              </a>
              .
            </>
          ) : (
            'To change it, get in touch with them.'
          )}
        </p>
      )}

      <ChoosePlanDialog open={choosing} onOpenChange={setChoosing} subscription={sub} />
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={`Cancel your ${sub.plan.name} plan?`}
        description={
          stripe
            ? `You won’t be charged again. You can keep watching until ${end ?? 'the end of this billing period'}, and resume any time before then.`
            : sub.provider === 'manual'
              ? 'Your complimentary plan ends right away, and only the operator can give it back.'
              : 'Your free plan ends right away. You can start a plan again whenever you like.'
        }
        confirmLabel={stripe ? 'Cancel plan' : 'End plan now'}
        cancelLabel="Keep plan"
        variant="danger"
        loading={cancel.isPending}
        onConfirm={doCancel}
      />
    </div>
  );
}

function NoMembership({
  subscription,
  staff,
  restricted,
}: {
  subscription: SubscriptionSummary | null;
  staff: boolean;
  restricted: boolean;
}) {
  const portal = useBillingPortalFlow();
  const system = useSystemInfo();
  const needsPayment =
    subscription?.provider === 'stripe' && ['incomplete', 'unpaid', 'paused'].includes(subscription.status);

  if (needsPayment && subscription) {
    return (
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-display text-2xl font-extrabold text-fg">{subscription.plan.name}</p>
          <Badge variant="danger">{formatSubscriptionStatus(subscription.status)}</Badge>
        </div>
        <p className="max-w-xl text-sm text-muted">
          Your plan is on hold until the payment goes through. Update your payment details to start watching
          again.
        </p>
        {!restricted && system.data?.billing.enabled && (
          <Button className="w-fit" onClick={portal.open} loading={portal.pending} leftIcon={<CreditCard aria-hidden="true" />}>
            Update payment details
          </Button>
        )}
      </div>
    );
  }

  if (staff) {
    return (
      <div className="grid gap-4">
        <p className="font-display text-2xl font-extrabold text-fg">You run this server</p>
        <p className="max-w-xl text-sm text-muted">
          Owners and admins can watch everything without a plan. Plans are what your members subscribe to.
        </p>
        {!restricted && (
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={routes.adminPlans}>Manage plans</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={routes.plans}>See the pricing page</Link>
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="font-display text-2xl font-extrabold text-fg">
        {subscription ? 'Your plan has ended' : 'No active plan'}
      </p>
      <p className="max-w-xl text-sm text-muted">
        {subscription
          ? `Your ${subscription.plan.name} plan is no longer active. Choose a plan to start watching again — your profiles, lists and history are still here.`
          : 'Choose a plan to start watching. Your profiles are ready and waiting.'}
      </p>
      {restricted ? (
        <RestrictedBillingNotice />
      ) : (
        <Button asChild className="w-fit">
          <Link href={routes.plans}>Choose a plan</Link>
        </Button>
      )}
    </div>
  );
}
