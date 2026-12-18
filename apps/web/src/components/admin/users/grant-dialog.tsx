'use client';

import { formatQuality, useAdminGrantSubscription, useAdminPlans } from '@vyntrix/app-core';
import type { AdminUserDetail } from '@vyntrix/contracts';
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
import { refusalMessage } from '../errors';
import { preferredPlanId, sortPlans } from '../plans/plan-form';
import { grantEndFromDateInput } from './user-rules';

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Give access: an access level with an optional end date and note (replaces the access the account has). */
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
  // Inactive levels cannot be given to anyone new; the account's own level stays listed so it can be kept.
  const levels = sortPlans((plans.data ?? []).filter((p) => p.isActive || p.id === user.subscription?.planId));
  const name = user.displayName ?? user.email;
  const startLevel = user.subscription?.planId ?? preferredPlanId(plans.data ?? []);

  useEffect(() => {
    if (!open) return;
    setPlanId('');
    setEndDate('');
    setNote('');
    setError(null);
    setDateError(null);
  }, [open]);
  useEffect(() => {
    if (open && !planId && startLevel) setPlanId(startLevel);
  }, [open, planId, startLevel]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!planId) {
      setError('Choose an access level.');
      return;
    }
    const end = grantEndFromDateInput(endDate);
    if (end === 'past' || end === 'invalid') {
      setDateError(end === 'past' ? 'Choose a date in the future, or leave it empty.' : 'Enter a valid date.');
      return;
    }
    setDateError(null);
    setError(null);
    grant.mutate(
      { userId: user.id, planId, currentPeriodEnd: end, note: note.trim() || null },
      {
        onSuccess: (summary) => {
          success('Access given', `${name} now has ${summary.plan.name}.`);
          onOpenChange(false);
        },
        onError: (err) => setError(refusalMessage(err, { not_found: 'This access level no longer exists. Choose another one.' })),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !grant.isPending && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Give access</DialogTitle>
          <DialogDescription>
            {name} gets the screens, picture quality and libraries of the level you choose.
            {user.subscription ? ` This replaces ${user.subscription.planName}.` : ''}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {error && <Alert variant="danger">{error}</Alert>}
          <FormField label="Access level" required>
            <Select
              value={planId}
              placeholder={plans.isPending ? 'Loading access levels…' : 'Choose an access level'}
              onValueChange={setPlanId}
              options={levels.map((p) => ({
                value: p.id,
                label: p.name,
                description: `${p.maxStreams} ${p.maxStreams === 1 ? 'screen' : 'screens'} · ${formatQuality(p.maxQuality)}${p.isActive ? '' : ' · inactive'}`,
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
            <Button type="submit" loading={grant.isPending} disabled={!planId}>
              Give access
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
