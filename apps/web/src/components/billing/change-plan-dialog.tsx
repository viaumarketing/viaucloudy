'use client';

import { formatDate, isApiError, useChangePlan } from '@viaucloudy/app-core';
import type { Plan, SubscriptionSummary } from '@viaucloudy/contracts';
import { ArrowRight, CreditCard, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { describePlanChange, isDowngrade, isFreePlan, priceDifferenceLabel, type PlanChangeLine } from './plan-logic';
import { useBillingPortalFlow } from './use-checkout-flow';

const CHANGE_ERRORS = {
  conflict: 'This change can’t be made online. Your plan stays as it is.',
  forbidden: 'Changing the plan is not available on a restricted profile. Switch to another profile first.',
  payment_required:
    'The payment for the new plan did not go through, so your plan was not changed. Update your payment method and try again.',
  not_found: 'That plan is no longer available. Pick another one.',
  billing_not_configured: 'Online payments are switched off on this server right now, so paid plans can’t be changed.',
};

export interface ChangePlanDialogProps {
  /** The subscription being changed (its plan is "from"). */
  subscription: SubscriptionSummary | null;
  /** The plan to switch to; null closes the dialog. */
  target: Plan | null;
  onOpenChange: (open: boolean) => void;
  /** Called with the updated subscription after a successful change. */
  onChanged?: (summary: SubscriptionSummary) => void;
}

/** Review a plan change (what gets better, what gets less) and confirm it (`POST /billing/change-plan`). */
export function ChangePlanDialog({ subscription, target, onOpenChange, onChanged }: ChangePlanDialogProps) {
  const open = !!(subscription && target);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {subscription && target && (
          <ChangePlanReview
            key={target.id}
            subscription={subscription}
            target={target}
            onDone={(summary) => {
              onChanged?.(summary);
              onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ChangePlanReview({
  subscription,
  target,
  onDone,
}: {
  subscription: SubscriptionSummary;
  target: Plan;
  onDone: (summary: SubscriptionSummary) => void;
}) {
  const change = useChangePlan();
  const portal = useBillingPortalFlow();
  const { success } = useToast();
  const [failure, setFailure] = useState<{ message: string; payment: boolean } | null>(null);
  const from = subscription.plan;
  const lines = describePlanChange(from, target);
  const downgrade = isDowngrade(lines);
  const difference = priceDifferenceLabel(from, target);
  const stripe = subscription.provider === 'stripe';

  const confirm = () => {
    setFailure(null);
    change.mutate(target.id, {
      onSuccess: (summary) => {
        success(`You’re on ${summary.plan.name} now`, 'Your new plan applies right away on every device.');
        onDone(summary);
      },
      onError: (error) =>
        setFailure({
          // 402: the prorated charge was declined and nothing changed; 409: trial / unpaid invoice (see
          // planChangeBlock). The server's message says what to do; the codes pick the fallback wording.
          message:
            isApiError(error, 'payment_required', 'conflict') && error.message
              ? error.message
              : describeError(error, CHANGE_ERRORS).message,
          payment: isApiError(error, 'payment_required'),
        }),
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          Switch from {from.name} to {target.name}?
        </DialogTitle>
        <DialogDescription>
          {stripe
            ? 'The change applies right away. Your next bill is adjusted for the days left in this billing period.'
            : isFreePlan(target)
              ? 'The change applies right away. There is nothing to pay.'
              : 'The change applies right away.'}
        </DialogDescription>
      </DialogHeader>

      <dl className="grid gap-2 rounded-xl border border-border bg-white/[0.03] p-4" aria-label="What changes">
        {lines.map((line) => (
          <ChangeLine key={line.key} line={line} />
        ))}
      </dl>

      {difference && (
        <p className="text-sm text-muted">
          That’s <strong className="font-semibold text-fg">{difference}</strong>
          {stripe && subscription.currentPeriodEnd
            ? `, from your next bill on ${formatDate(subscription.currentPeriodEnd)}.`
            : '.'}
        </p>
      )}
      {downgrade && (
        <Alert variant="warning">
          {target.name} includes less than your current plan. Screens and profiles above the new limit stop
          working until you switch back.
        </Alert>
      )}
      {failure && (
        <Alert
          variant="danger"
          action={
            failure.payment && stripe ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={portal.open}
                loading={portal.pending}
                leftIcon={<CreditCard aria-hidden="true" />}
              >
                Update payment method
              </Button>
            ) : undefined
          }
        >
          {failure.message}
        </Alert>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Keep {from.name}</Button>
        </DialogClose>
        <Button onClick={confirm} loading={change.isPending}>
          Switch to {target.name}
        </Button>
      </DialogFooter>
    </>
  );
}

function ChangeLine({ line }: { line: PlanChangeLine }) {
  const tone =
    line.key === 'price' || line.direction === 'same'
      ? 'text-fg'
      : line.direction === 'up'
        ? 'text-success'
        : 'text-warning';
  const Icon = line.key === 'price' ? null : line.direction === 'up' ? TrendingUp : line.direction === 'down' ? TrendingDown : null;
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_1fr] items-baseline gap-3 text-sm sm:grid-cols-[9rem_1fr]">
      <dt className="text-muted">{line.label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="text-muted line-through decoration-white/30">{line.from}</span>
        <ArrowRight className="size-3.5 shrink-0 text-subtle" aria-label="to" />
        <span className={cn('inline-flex items-center gap-1 font-semibold', tone)}>
          {Icon && <Icon className="size-3.5" aria-hidden="true" />}
          {line.to}
        </span>
      </dd>
    </div>
  );
}
