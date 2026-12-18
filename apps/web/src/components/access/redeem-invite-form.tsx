'use client';

import { useRedeemInvite } from '@vyntrix/app-core';
import type { SubscriptionSummary } from '@vyntrix/contracts';
import { Ticket } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Button, FormField, Input } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { inviteCodeFrom } from './invite-code';

export const REDEEM_ERRORS = {
  invite_invalid: 'This invite link doesn’t work any more. It may have expired or been used up. Ask for a new one.',
  conflict: 'Owners and admins already have full access. This invite link is for someone else.',
  forbidden: 'Invite links are used from a grown-up’s profile. Switch profile first.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
};

export interface RedeemInviteFormProps {
  /** Called once the account has its new access (`me` is already refreshed). */
  onRedeemed: (access: SubscriptionSummary) => void;
}

/** "Paste your invite link": for someone who already has an account. */
export function RedeemInviteForm({ onRedeemed }: RedeemInviteFormProps) {
  const redeem = useRedeemInvite();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const code = inviteCodeFrom(value);
    if (!code) {
      setError(value.trim() ? 'That doesn’t look like an invite link. Paste the whole link you were sent.' : 'Paste your invite link.');
      return inputRef.current?.focus();
    }
    setError(null);
    // Not `mutate`'s callbacks: the refreshed `me` gives the account access, which usually swaps this form out
    // of the page before they would run (React Query skips them once the component is gone).
    redeem.mutateAsync(code).then(onRedeemed, (err: unknown) => {
      setError(describeError(err, REDEEM_ERRORS).message);
      inputRef.current?.focus();
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Use an invite link" className="grid gap-3">
      <FormField
        label="Invite link"
        description="The link the server owner sent you, like https://…/invite/…"
        error={error ?? undefined}
      >
        <Input
          ref={inputRef}
          name="invite"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
        />
      </FormField>
      <Button type="submit" className="w-fit" loading={redeem.isPending} leftIcon={<Ticket aria-hidden="true" />}>
        Use invite link
      </Button>
    </form>
  );
}
