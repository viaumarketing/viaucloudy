'use client';

import { isApiError, useResetPassword } from '@viaucloudy/app-core';
import { CircleCheck, Link2Off } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, EmptyState, FormField, PasswordInput } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import {
  collectErrors,
  PASSWORD_HINT,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/validation';
import { AuthCard } from './auth-card';

type Field = 'password' | 'confirm';

/** Choose a new password with the emailed token. Every device is signed out afterwards. */
export function ResetPasswordForm({ token }: { token: string | null }) {
  const reset = useResetPassword();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const invalidLink = !token || isApiError(reset.error, 'invalid_token');
  if (invalidLink) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState
          icon={<Link2Off aria-hidden="true" />}
          title="This reset link does not work"
          description="It may have expired (links last one hour), been used already, or been copied incompletely. Request a new one."
          action={
            <Button asChild>
              <Link href={routes.forgotPassword}>Request a new link</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (reset.isSuccess) {
    return (
      <AuthCard title="Password changed">
        <div className="flex flex-col items-start gap-4" role="status">
          <div className="flex size-12 items-center justify-center rounded-xl bg-success/15 text-success">
            <CircleCheck className="size-6" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted">
            Your new password is set. For your security, every device was signed out — sign in again to
            continue.
          </p>
          <Button asChild fullWidth size="lg">
            <Link href={routes.login}>Sign in</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors<Field>({
      password: validateNewPassword(password),
      confirm: validatePasswordConfirmation(password, confirm),
    });
    setErrors(found);
    if (found.password) return passwordRef.current?.focus();
    if (found.confirm) return confirmRef.current?.focus();
    reset.mutate({ token, password });
  };

  return (
    <AuthCard title="Choose a new password" description="Pick something you do not use anywhere else.">
      {reset.error && (
        <Alert variant="danger" className="mb-5">
          {describeError(reset.error).message}
        </Alert>
      )}
      <form noValidate onSubmit={onSubmit} className="grid gap-4" aria-label="Choose a new password">
        <FormField label="New password" description={PASSWORD_HINT} error={errors.password}>
          <PasswordInput
            ref={passwordRef}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        </FormField>
        <FormField label="Confirm new password" error={errors.confirm}>
          <PasswordInput
            ref={confirmRef}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </FormField>
        <Button type="submit" size="lg" fullWidth loading={reset.isPending} className="mt-2">
          Save new password
        </Button>
      </form>
    </AuthCard>
  );
}
