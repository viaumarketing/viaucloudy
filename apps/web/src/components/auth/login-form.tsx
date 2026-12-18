'use client';

import { useSignIn, useSystemInfo } from '@vyntrix/app-core';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { GuestOnly } from '@/components/guards/guard';
import { Alert, Button, FormField, Input, PasswordInput } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { describeError } from '@/lib/errors';
import { routes, withParams, type Notice } from '@/lib/routes';
import { collectErrors, validateEmail } from '@/lib/validation';
import { AuthCard } from './auth-card';
import { NoticeBanner } from './notice-banner';

export interface LoginFormProps {
  next: string | null;
  notice: Notice | null;
}

type Field = 'email' | 'password';

/** Sign in with email + password; <GuestOnly> continues to `next` (or "waiting for access" / profiles) once signed in. */
export function LoginForm({ next, notice }: LoginFormProps) {
  const signIn = useSignIn();
  const brandName = useBrandName();
  const system = useSystemInfo();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors<Field>({
      email: validateEmail(email),
      password: password ? null : 'Enter your password.',
    });
    setErrors(found);
    if (found.email) return emailRef.current?.focus();
    if (found.password) return passwordRef.current?.focus();
    signIn.mutate({ email: email.trim(), password });
  };

  const failure = signIn.error
    ? describeError(signIn.error, {
        invalid_credentials: 'That email and password do not match an account. Check them and try again.',
        rate_limited: 'Too many sign-in attempts. Wait a minute and try again.',
      }).message
    : null;
  const signupHref = withParams(routes.signup, { next });

  return (
    <GuestOnly next={next}>
      <AuthCard
        title="Sign in"
        description="Welcome back. Sign in to keep watching."
        footer={
          system.data?.setupRequired ? (
            <>
              This server has no owner yet.{' '}
              <Link href={routes.setup} className="font-semibold text-fg hover:underline">
                Set it up
              </Link>
            </>
          ) : system.data?.registrationOpen === false ? (
            <>New accounts are created by the server owner.</>
          ) : (
            <>
              New to {brandName}?{' '}
              <Link href={signupHref} className="font-semibold text-fg hover:underline">
                Create an account
              </Link>
            </>
          )
        }
      >
        <div className="mb-5 grid gap-3 empty:hidden">
          <NoticeBanner notice={notice} />
          {failure && <Alert variant="danger">{failure}</Alert>}
        </div>
        <form noValidate onSubmit={onSubmit} className="grid gap-4" aria-label="Sign in">
          <FormField label="Email" error={errors.email}>
            <Input
              ref={emailRef}
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
          </FormField>
          <FormField
            label="Password"
            error={errors.password}
            labelAside={
              <Link
                href={routes.forgotPassword}
                className="focus-ring rounded text-xs font-medium text-muted hover:text-fg"
              >
                Forgot password?
              </Link>
            }
          >
            <PasswordInput
              ref={passwordRef}
              name="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <Button type="submit" size="lg" fullWidth loading={signIn.isPending} className="mt-2">
            Sign in
          </Button>
        </form>
      </AuthCard>
    </GuestOnly>
  );
}
