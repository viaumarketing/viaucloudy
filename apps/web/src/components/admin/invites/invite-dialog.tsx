'use client';

import { formatQuality, useAdminCreateInvite, useAdminPlans } from '@vyntrix/app-core';
import type { CreatedInvite } from '@vyntrix/contracts';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Checkbox,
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
  useToast,
} from '@/components/ui';
import { fieldErrors } from '@/lib/errors';
import { Facts } from '../admin-ui';
import { refusalMessage } from '../errors';
import { activePlans, preferredPlanId } from '../plans/plan-form';
import {
  emptyInviteForm,
  formatAccessDays,
  formatInviteExpiry,
  toCreateInviteInput,
  validateInviteForm,
  type InviteFormErrors,
  type InviteFormValues,
} from './invite-form';

const Days = () => <span className="pointer-events-none pr-2 text-sm text-subtle">days</span>;

/**
 * New invite link: which access level, for whom, how many people, when the link expires and how long the access
 * lasts. Once made, the link is shown with a Copy button. The server keeps only a hash, so it is shown only once.
 */
export function InviteDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const plans = useAdminPlans({ enabled: open });
  const create = useAdminCreateInvite();
  const [values, setValues] = useState<InviteFormValues>(() => emptyInviteForm());
  const [errors, setErrors] = useState<InviteFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const levels = activePlans(plans.data ?? []);

  useEffect(() => {
    if (!open) return;
    setValues(emptyInviteForm());
    setErrors({});
    setFormError(null);
    setCreated(null);
  }, [open]);
  const startLevel = preferredPlanId(plans.data ?? []);
  useEffect(() => {
    if (open && !values.planId && startLevel) setValues((v) => ({ ...v, planId: startLevel }));
  }, [open, values.planId, startLevel]);

  const set = <K extends keyof InviteFormValues>(key: K, value: InviteFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateInviteForm(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    create.mutate(toCreateInviteInput(values), {
      onSuccess: setCreated,
      onError: (error) => {
        const fields = fieldErrors(error) as InviteFormErrors;
        if (Object.keys(fields).length) setErrors(fields);
        setFormError(refusalMessage(error, { not_found: 'This access level no longer exists. Choose another one.' }));
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent size="lg">
        {created ? (
          <CreatedLink created={created} onDone={() => onOpenChange(false)} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>New invite link</DialogTitle>
              <DialogDescription>
                Whoever opens the link can make an account and start watching with the access level you choose.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} noValidate className="grid gap-4">
              {formError && (
                <Alert variant="danger" title="The invite link was not made">
                  {formError}
                </Alert>
              )}
              {plans.isSuccess && levels.length === 0 && (
                <Alert variant="warning" title="No active access level">
                  Create or activate an access level first: it decides what invited people can watch.
                </Alert>
              )}
              <FormField label="Access level" required error={errors.planId}>
                <Select
                  value={values.planId}
                  placeholder={plans.isPending ? 'Loading access levels…' : 'Choose an access level'}
                  onValueChange={(planId) => set('planId', planId)}
                  options={levels.map((p) => ({
                    value: p.id,
                    label: p.isDefault ? `${p.name} (default)` : p.name,
                    description: `${p.maxStreams} ${p.maxStreams === 1 ? 'screen' : 'screens'} · ${formatQuality(p.maxQuality)} · ${
                      p.restrictLibraries ? p.libraryNames?.join(', ') || 'Some libraries' : 'All libraries'
                    }`,
                  }))}
                />
              </FormField>
              <FormField label="Who is it for?" description="Only you see this, e.g. “Mom” or “The Smiths”." error={errors.note}>
                <Input value={values.note} maxLength={120} onChange={(e) => set('note', e.target.value)} />
              </FormField>
              <FormField
                label="How many people can use it"
                description="1 for a link meant for one person. Everyone makes their own account."
                error={errors.maxUses}
                className="sm:w-72"
              >
                <Input value={values.maxUses} inputMode="numeric" onChange={(e) => set('maxUses', e.target.value.replace(/\D/g, ''))} />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid content-start gap-2">
                  <FormField label="Link expires after" description="Nobody can join with it after that." error={errors.expiresInDays}>
                    <Input
                      value={values.neverExpires ? '' : values.expiresInDays}
                      inputMode="numeric"
                      disabled={values.neverExpires}
                      endAdornment={<Days />}
                      onChange={(e) => set('expiresInDays', e.target.value.replace(/\D/g, ''))}
                    />
                  </FormField>
                  <Checkbox
                    label="Never expires"
                    checked={values.neverExpires}
                    onCheckedChange={(checked) => {
                      set('neverExpires', checked);
                      setErrors((e) => ({ ...e, expiresInDays: undefined }));
                    }}
                  />
                </div>
                <div className="grid content-start gap-2">
                  <FormField label="Access lasts" description="Counted from the day each person joins." error={errors.accessDays}>
                    <Input
                      value={values.noEndDate ? '' : values.accessDays}
                      inputMode="numeric"
                      disabled={values.noEndDate}
                      endAdornment={<Days />}
                      onChange={(e) => set('accessDays', e.target.value.replace(/\D/g, ''))}
                    />
                  </FormField>
                  <Checkbox
                    label="No end date"
                    checked={values.noEndDate}
                    onCheckedChange={(checked) => {
                      set('noEndDate', checked);
                      setErrors((e) => ({ ...e, accessDays: undefined }));
                    }}
                  />
                </div>
              </div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost" disabled={create.isPending}>
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="submit" loading={create.isPending} disabled={levels.length === 0}>
                  Make invite link
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The new link, shown once, with a Copy button. */
function CreatedLink({ created, onDone }: { created: CreatedInvite; onDone: () => void }) {
  const { success, error } = useToast();
  const [copied, setCopied] = useState(false);
  const { invite, url } = created;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      success('Invite link copied', 'Send it by message, e-mail or chat.');
    } catch {
      error('Copy did not work', 'Select the link and copy it by hand.');
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Your invite link is ready</DialogTitle>
        <DialogDescription>
          {invite.note ? `Send it to ${invite.note}.` : 'Send it to the people you want to invite.'} They open it, make an
          account and can start watching.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <Alert variant="warning" title="Copy it now">
          For safety the link is shown only once. If you lose it, revoke it and make a new one.
        </Alert>
        <div className="flex gap-2">
          <Input value={url} readOnly aria-label="Invite link" className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="secondary" leftIcon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <Facts
          items={[
            { label: 'Access level', value: invite.planName },
            { label: 'People who can use it', value: invite.maxUses.toLocaleString('en') },
            { label: 'Link expires', value: formatInviteExpiry(invite) },
            { label: 'Access lasts', value: formatAccessDays(invite.accessDays) },
          ]}
        />
      </div>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}
