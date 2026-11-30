'use client';

import { formatPrice, formatQuality, usePlans, useSystemInfo } from '@viaucloudy/app-core';
import type { Plan, SubscriptionSummary } from '@viaucloudy/contracts';
import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  RadioGroup,
  Skeleton,
} from '@/components/ui';
import { ChangePlanReview } from './change-plan-dialog';
import { planAction, profilesLabel, screensLabel } from './plan-logic';
import { PlanNoticeContent, type PlanNotice } from './plan-notices';
import { useCheckoutFlow } from './use-checkout-flow';

type Step = { kind: 'pick' } | { kind: 'review'; plan: Plan } | { kind: 'notice'; notice: PlanNotice };

export interface ChoosePlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The account's subscription (live or not); null without one. */
  subscription: SubscriptionSummary | null;
}

/**
 * "Change plan" on the account page: pick another plan, then review what changes (change-plan), go to checkout
 * (free → paid), or read why it can't be done online (no payments, complimentary plan …).
 */
export function ChoosePlanDialog({ open, onOpenChange, subscription }: ChoosePlanDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        {open && <ChoosePlanSteps subscription={subscription} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ChoosePlanSteps({ subscription, onDone }: { subscription: SubscriptionSummary | null; onDone: () => void }) {
  const plans = usePlans();
  const system = useSystemInfo();
  const checkout = useCheckoutFlow();
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [picked, setPicked] = useState<string | null>(null);
  const currentId = subscription?.plan.id ?? null;
  const options = (plans.data ?? []).filter((p) => p.id !== currentId);

  if (step.kind === 'review' && subscription) {
    return <ChangePlanReview subscription={subscription} target={step.plan} onDone={onDone} />;
  }
  if (step.kind === 'notice') return <PlanNoticeContent notice={step.notice} current={subscription} />;

  const choose = () => {
    const plan = options.find((p) => p.id === picked);
    if (!plan) return;
    const action = planAction(plan, {
      signedIn: true,
      isRestrictedProfile: false,
      subscription,
      billingEnabled: system.data?.billing.enabled ?? false,
    });
    switch (action.kind) {
      case 'change':
        return setStep({ kind: 'review', plan });
      case 'checkout':
      case 'activate_free':
        return checkout.start(plan);
      case 'payments_unavailable':
      case 'contact_operator':
        return setStep({ kind: 'notice', notice: { kind: action.kind, plan } });
      case 'cancel_first':
        return setStep({ kind: 'notice', notice: { kind: 'cancel_first', plan, reason: action.reason } });
      default:
        return undefined;
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change your plan</DialogTitle>
        <DialogDescription>
          {subscription ? `You’re on ${subscription.plan.name}. ` : ''}Pick the plan you want, then review the
          change before anything happens.
        </DialogDescription>
      </DialogHeader>
      {plans.isPending ? (
        <div className="grid gap-3">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      ) : plans.isError ? (
        <ErrorState
          size="sm"
          error={plans.error}
          title="We couldn’t load the plans"
          onRetry={() => void plans.refetch()}
          retrying={plans.isFetching}
        />
      ) : options.length === 0 ? (
        <p className="text-sm text-muted">There are no other plans on offer right now.</p>
      ) : (
        <RadioGroup
          aria-label="Plans"
          variant="cards"
          // '' (nothing picked yet) keeps the group controlled from the first render.
          value={picked ?? ''}
          onValueChange={setPicked}
          className="gap-3"
          options={options.map((plan) => ({
            value: plan.id,
            label: (
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-display text-base font-bold">{plan.name}</span>
                <span className="font-semibold tabular-nums">{formatPrice(plan, { intervalStyle: 'long' })}</span>
              </span>
            ),
            description: (
              <span className="text-sm">
                {formatQuality(plan.maxQuality, 'long')} · {screensLabel(plan.maxStreams)} ·{' '}
                {profilesLabel(plan.maxProfiles)}
              </span>
            ),
          }))}
        />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button onClick={choose} disabled={!picked} loading={!!checkout.pendingPlanId}>
          Continue
        </Button>
      </DialogFooter>
    </>
  );
}
