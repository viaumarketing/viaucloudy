'use client';

import { formatPrice, useAdminGrantSubscription, useAdminPlans } from '@viaucloudy/app-core';
import { ApiError } from '@viaucloudy/api-client';
import type { AdminUserDetail } from '@viaucloudy/contracts';
import { useEffect, useState, type FormEvent } from 'react';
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
  FormField,
  Input,
  Select,
  Textarea,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { grantEndFromDateInput } from './user-rules';

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Grant complimentary plan: a manual subscription with an optional end date (replaces an existing grant). */
export function GrantDialog({
  user,
  open,
  onOpenChange,
}: {
  user: AdminUserDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const plans = useAdminPlans({ enabled: open });
  const grant = useAdminGrantSubscription();
  const { success } = useToast();
  const [planId, setPlanId] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [stripeConflict, setStripeConflict] = useState(false);
  const active = (plans.data ?? []).filter((p) => p.isActive || p.id === user.subscription?.planId);

  useEffect(() => {
    if (!open) return;
    setPlanId(user.subscription?.planId ?? '');
    setEndDate('');
    setNote('');
    setError(null);
    setDateError(null);
    setStripeConflict(false);
  }, [open, user.subscription?.planId]);
  useEffect(() => {
    if (open && !planId && active.length > 0) setPlanId(active.find((p) => p.isFeatured)?.id ?? active[0]!.id);
  }, [open, planId, active]);

  const send = (force: boolean) => {
    const end = grantEndFromDateInput(endDate);
    if (end === 'past' || end === 'invalid') {
      setDateError(end === 'past' ? 'Choose a date in the future, or leave it empty.' : 'Enter a valid date.');
      return;
    }
    setDateError(null);
    setError(null);
    grant.mutate(
      { userId: user.id, planId, currentPeriodEnd: end, note: note.trim() || null, force },
      {
        onSuccess: (summary) => {
          success('Complimentary plan granted', `${user.displayName ?? user.email} now has ${summary.plan.name}.`);
          onOpenChange(false);
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'conflict' && !force) {
            setStripeConflict(true);
            return;
          }
          setError(describeError(err).message);
        },
      },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!planId) {
      setError('Choose a plan.');
      return;
    }
    send(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !grant.isPending && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Grant complimentary plan</DialogTitle>
          <DialogDescription>
            {user.displayName ?? user.email} gets the plan’s screens, quality and libraries without paying. A previous
            complimentary plan is replaced.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {error && <Alert variant="danger">{error}</Alert>}
          {stripeConflict && (
            <Alert
              variant="warning"
              title="This member pays through Stripe"
              action={
                <Button size="sm" variant="danger" loading={grant.isPending} onClick={() => send(true)}>
                  Cancel Stripe and grant
                </Button>
              }
            >
              Granting cancels their Stripe subscription right away (no refund is made automatically).
            </Alert>
          )}
          <FormField label="Plan" required>
            <Select
              value={planId}
              placeholder={plans.isPending ? 'Loading plans…' : 'Choose a plan'}
              onValueChange={setPlanId}
              options={active.map((p) => ({
                value: p.id,
                label: p.name,
                description: `${formatPrice(p)} · ${p.maxStreams} ${p.maxStreams === 1 ? 'screen' : 'screens'} · ${p.maxQuality}${p.isActive ? '' : ' · inactive'}`,
              }))}
            />
          </FormField>
          <FormField label="End date" description="Optional. Leave empty for no end date. Access ends at the end of that day." error={dateError}>
            <Input type="date" min={todayInput()} value={endDate} onChange={(e) => setEndDate(e.target.value)} className="sm:w-56" />
          </FormField>
          <FormField label="Note" description="Only staff see it, e.g. “Family”.">
            <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </FormField>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" loading={grant.isPending && !stripeConflict} disabled={!planId}>
              Grant plan
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
