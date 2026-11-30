'use client';

import { useSignUp, useSystemInfo } from '@viaucloudy/app-core';
import { UserRoundPlus } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { GuestOnly } from '@/components/guards/guard';
import {
  Alert,
  Button,
  Checkbox,
  EmptyState,
  FormField,
  FullPageSpinner,
  Input,
  PasswordInput,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { describeError, fieldErrors } from '@/lib/errors';
import { loginHref, routes } from '@/lib/routes';
import { collectErrors, PASSWORD_HINT, validateEmail, validateNewPassword } from '@/lib/validation';
import { AuthCard } from './auth-card';

type Field = 'displayName' | 'email' | 'password' | 'terms';

export interface SignupFormProps {
  next: string | null;
  /** Pre-fills the email field (the landing page's "Get started" form). */
  initialEmail?: string | null;
  /** Shown above the form (e.g. the plan picked on the pricing page). */
  aside?: ReactNode;
}

/** Create an account; then plans (no subscription yet) or profiles (staff / already subscribed). */
export function SignupForm({ next, initialEmail, aside }: SignupFormProps) {
  const signUp = useSignUp();
  const system = useSystemInfo();
  const brandName = useBrandName();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(initialEmail?.trim() ?? '');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const refs = {
    displayName: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };
  const termsRef = useRef<HTMLButtonElement>(null);
  const termsErrorId = useId();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors<Field>({
      displayName: displayName.trim().length > 60 ? 'Use at most 60 characters.' : null,
      email: validateEmail(email),
      password: validateNewPassword(password),
      terms: terms ? null : 'Please accept the terms to continue.',
    });
    setErrors(found);
    const first = (['displayName', 'email', 'password'] as const).find((key) => found[key]);
    if (first) return refs[first].current?.focus();
    if (found.terms) return termsRef.current?.focus();
    signUp.mutate(
      { email: email.trim(), password, displayName: displayName.trim() || undefined },
      { onError: (err) => setErrors(fieldErrors(err)) },
    );
  };

  if (system.isPending) return <FullPageSpinner />;
  const closed = system.data && !system.data.registrationOpen && !system.data.setupRequired;

  const failure = signUp.error
    ? describeError(signUp.error, {
        conflict: 'An account with this email already exists. Sign in instead, or reset your password.',
        forbidden: 'This server is not accepting new accounts right now.',
        rate_limited: 'Too many sign-up attempts. Wait a few minutes and try again.',
      }).message
    : null;

  return (
    <GuestOnly next={next} welcome>
      {closed ? (
        <div className="mx-auto max-w-lg px-4 py-16">
          <EmptyState
            icon={<UserRoundPlus aria-hidden="true" />}
            title="Sign-ups are closed"
            description={`New accounts on ${brandName} are created by the people who run it. If you already have an account, sign in.`}
            action={
              <Button asChild>
                <Link href={loginHref(next)}>Sign in</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <AuthCard
          title="Create your account"
          description="One account for every screen. You can choose a plan right after."
          footer={
            <>
              Already have an account?{' '}
              <Link href={loginHref(next)} className="font-semibold text-fg hover:underline">
                Sign in
              </Link>
            </>
          }
        >
          <div className="mb-5 grid gap-3 empty:hidden">
            {system.data?.setupRequired && (
              <Alert variant="info" title="This will be the owner account">
                This server has no accounts yet, so the first one runs it. The{' '}
                <Link href={routes.setup}>setup wizard</Link> walks you through it.
              </Alert>
            )}
            {aside}
            {failure && <Alert variant="danger">{failure}</Alert>}
          </div>
          <form noValidate onSubmit={onSubmit} className="grid gap-4" aria-label="Create account">
            <FormField
              label="Your name"
              description="Shown on your first profile. You can change it later."
              error={errors.displayName}
            >
              <Input
                ref={refs.displayName}
                name="name"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={60}
                autoFocus
              />
            </FormField>
            <FormField label="Email" required error={errors.email}>
              <Input
                ref={refs.email}
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </FormField>
            <FormField label="Password" required description={PASSWORD_HINT} error={errors.password}>
              <PasswordInput
                ref={refs.password}
                name="new-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormField>
            <div className="grid gap-1.5">
              <Checkbox
                ref={termsRef}
                checked={terms}
                onCheckedChange={setTerms}
                invalid={!!errors.terms}
                aria-describedby={errors.terms ? termsErrorId : undefined}
                label={
                  <>
                    I agree to the{' '}
                    <Link
                      href={routes.terms}
                      className="font-medium text-fg underline underline-offset-2"
                      target="_blank"
                    >
                      Terms of use
                    </Link>{' '}
                    and{' '}
                    <Link
                      href={routes.privacy}
                      className="font-medium text-fg underline underline-offset-2"
                      target="_blank"
                    >
                      Privacy policy
                    </Link>
                    .
                  </>
                }
              />
              {errors.terms && (
                <p id={termsErrorId} role="alert" className="pl-8 text-xs font-medium text-danger">
                  {errors.terms}
                </p>
              )}
            </div>
            <Button type="submit" size="lg" fullWidth loading={signUp.isPending} className="mt-2">
              Create account
            </Button>
          </form>
        </AuthCard>
      )}
    </GuestOnly>
  );
}
