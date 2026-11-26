'use client';

import { useForgotPassword } from '@viaucloudy/app-core';
import { MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, FormField, Input } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { validateEmail } from '@/lib/validation';
import { AuthCard } from './auth-card';

/** Request a password-reset link. The server answers the same for unknown emails (no account enumeration). */
export function ForgotPasswordForm() {
  const forgot = useForgotPassword();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const problem = validateEmail(email);
    setError(problem);
    if (problem) return inputRef.current?.focus();
    forgot.mutate({ email: email.trim() });
  };

  if (forgot.isSuccess) {
    return (
      <AuthCard
        title="Check your email"
        footer={
          <Link href={routes.login} className="font-semibold text-fg hover:underline">
            Back to sign in
          </Link>
        }
      >
        <div className="flex flex-col items-start gap-4" role="status">
          <div className="flex size-12 items-center justify-center rounded-xl bg-success/15 text-success">
            <MailCheck className="size-6" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted">
            If an account exists for <strong className="text-fg">{email.trim()}</strong>, we have sent a link
            to reset its password. The link works for one hour.
          </p>
          <p className="text-sm text-muted">
            No email? Check your spam folder, or ask the server owner to check that email is set up.
          </p>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Reset your password"
      description="Enter the email you sign in with and we will send you a link to choose a new password."
      footer={
        <Link href={routes.login} className="font-semibold text-fg hover:underline">
          Back to sign in
        </Link>
      }
    >
      {forgot.error && (
        <Alert variant="danger" className="mb-5">
          {
            describeError(forgot.error, {
              rate_limited: 'Too many requests. Wait a few minutes and try again.',
            }).message
          }
        </Alert>
      )}
      <form noValidate onSubmit={onSubmit} className="grid gap-4" aria-label="Request password reset">
        <FormField label="Email" error={error}>
          <Input
            ref={inputRef}
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
        </FormField>
        <Button type="submit" size="lg" fullWidth loading={forgot.isPending}>
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}
