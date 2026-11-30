'use client';

import { useLegalInfo, useSession } from '@viaucloudy/app-core';
import type { Plan, SubscriptionSummary } from '@viaucloudy/contracts';
import { Mail, Settings } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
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
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { routes } from '@/lib/routes';

/** Who to contact about access and billing: the operator from the legal settings, else "the team behind X". */
export function useOperatorContact() {
  const legal = useLegalInfo();
  const brandName = useBrandName();
  const operator = legal.data?.operatorName?.trim() || null;
  const email = legal.data?.contactEmail?.trim() || null;
  return { operator, email, displayName: operator ?? `the team behind ${brandName}`, brandName };
}

/** "contact Example Media (help@example.com)" with a mailto link when an address is published. */
export function ContactOperator({ subject }: { subject?: string }) {
  const { displayName, email } = useOperatorContact();
  if (!email) return <>contact {displayName}</>;
  const href = `mailto:${email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
  return (
    <>
      contact {displayName} at{' '}
      <a href={href} className="font-medium [overflow-wrap:anywhere] text-fg underline underline-offset-2">
        {email}
      </a>
    </>
  );
}

/** Owners and admins get a pointer to where payments are set up. */
function OwnerPaymentsHint() {
  const { isStaff, isRestrictedProfile } = useSession();
  if (!isStaff || isRestrictedProfile) return null;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-white/[0.03] p-4 text-sm text-muted sm:flex-row sm:items-center">
      <p className="flex-1">
        <span className="font-semibold text-fg">You run this server.</span> Add your Stripe keys in Admin ›
        Settings › Payments to sell plans online.
      </p>
      <Button asChild size="sm" variant="secondary">
        <Link href={`${routes.adminSettings}#payments`}>
          <Settings aria-hidden="true" />
          Payment settings
        </Link>
      </Button>
    </div>
  );
}

/** Banner on the plans page while Stripe is not configured (`billing.enabled` false). */
export function PaymentsUnavailableBanner({ hasFreePlan }: { hasFreePlan: boolean }) {
  const { brandName } = useOperatorContact();
  return (
    <div className="grid gap-3">
      <Alert variant="info" title="Online payment isn’t available yet">
        {brandName} doesn’t take card payments on this website yet. To get a plan,{' '}
        <ContactOperator subject={`${brandName} plan`} /> and they can add it to your account.
        {hasFreePlan && ' Free plans can be started right away.'}
      </Alert>
      <OwnerPaymentsHint />
    </div>
  );
}

export type PlanNotice =
  | { kind: 'payments_unavailable'; plan: Plan }
  | { kind: 'cancel_first'; plan: Plan; reason: 'free_plan' | 'currency' }
  | { kind: 'contact_operator'; plan: Plan };

function useNoticeBody({
  notice,
  current,
}: {
  notice: PlanNotice;
  current: SubscriptionSummary | null;
}): { title: string; body: ReactNode; action?: ReactNode } {
  const { plan } = notice;
  const { brandName } = useOperatorContact();
  switch (notice.kind) {
    case 'payments_unavailable':
      return {
        title: 'Online payment isn’t available yet',
        body: (
          <>
            {brandName} can’t take card payments on this website yet. To get the {plan.name} plan,{' '}
            <ContactOperator subject={`${plan.name} plan`} /> and they can add it to your account.
          </>
        ),
      };
    case 'cancel_first':
      return {
        title: `Switching to ${plan.name}`,
        body:
          notice.reason === 'currency' ? (
            <>
              {plan.name} is billed in {plan.currency.toUpperCase()}, but your current plan is billed in{' '}
              {current?.plan.currency.toUpperCase() ?? 'another currency'}. To switch, cancel your current plan
              from your account and choose {plan.name} once it has ended.
            </>
          ) : (
            <>
              {plan.name} is free. To move to it, cancel your paid {current?.plan.name ?? ''} plan from your
              account first. You keep watching until the end of the period you paid for, and can start{' '}
              {plan.name} after that.
            </>
          ),
        action: (
          <Button asChild>
            <Link href={`${routes.account}#membership`}>Go to your account</Link>
          </Button>
        ),
      };
    case 'contact_operator':
      return {
        title: `Ask for ${plan.name}`,
        body: (
          <>
            Your {current?.plan.name ?? 'current'} plan was set up for you by the people who run {brandName}.
            To switch to {plan.name}, <ContactOperator subject={`Switch to ${plan.name}`} />.
          </>
        ),
      };
  }
}

/** Explains why a plan can’t be chosen online right now, and what to do instead. */
export function PlanNoticeDialog({
  notice,
  current,
  onOpenChange,
}: {
  notice: PlanNotice | null;
  current: SubscriptionSummary | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={!!notice} onOpenChange={onOpenChange}>
      <DialogContent size="md">{notice && <PlanNoticeContent notice={notice} current={current} />}</DialogContent>
    </Dialog>
  );
}

export function PlanNoticeContent({ notice, current }: { notice: PlanNotice; current: SubscriptionSummary | null }) {
  const { title, body, action } = useNoticeBody({ notice, current });
  const { email } = useOperatorContact();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription asChild>
          <div className="text-sm text-muted [&_a]:text-fg">{body}</div>
        </DialogDescription>
      </DialogHeader>
      {notice.kind === 'payments_unavailable' && <OwnerPaymentsHint />}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Close</Button>
        </DialogClose>
        {action ??
          (email ? (
            <Button asChild>
              <a href={`mailto:${email}?subject=${encodeURIComponent(`${notice.plan.name} plan`)}`}>
                <Mail aria-hidden="true" />
                Email us
              </a>
            </Button>
          ) : null)}
      </DialogFooter>
    </>
  );
}
