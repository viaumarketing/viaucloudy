'use client';

import { useQueryClient } from '@tanstack/react-query';
import { queryKeys, useSession, useSignUp, useSystemInfo } from '@viaucloudy/app-core';
import { ArrowRight, Check, CreditCard, FolderOpen, KeyRound, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import { postAuthDestination } from '@/components/guards/rules';
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  FormField,
  FullPageSpinner,
  Input,
  PasswordInput,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { describeError, fieldErrors } from '@/lib/errors';
import { routes } from '@/lib/routes';
import {
  collectErrors,
  PASSWORD_HINT,
  validateEmail,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/validation';

type Step = 'welcome' | 'account' | 'done' | 'member';
const STEPS: { id: Step; label: string }[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'account', label: 'Owner account' },
  { id: 'done', label: 'Next steps' },
];

function Stepper({ current }: { current: Step }) {
  const index = STEPS.findIndex((s) => s.id === (current === 'member' ? 'done' : current));
  return (
    <ol className="mb-8 flex items-center gap-2" aria-label="Setup progress">
      {STEPS.map((step, i) => (
        <li
          key={step.id}
          className="flex flex-1 items-center gap-2"
          aria-current={i === index ? 'step' : undefined}
        >
          <span
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold',
              i < index
                ? 'bg-success text-bg'
                : i === index
                  ? 'bg-brand-fill-gradient text-on-primary'
                  : 'bg-white/8 text-muted',
            )}
          >
            {i < index ? <Check className="size-4" aria-hidden="true" /> : i + 1}
          </span>
          <span
            className={cn('hidden text-xs font-semibold sm:block', i === index ? 'text-fg' : 'text-subtle')}
          >
            {step.label}
          </span>
          {i < STEPS.length - 1 && <span className="h-px flex-1 bg-border" aria-hidden="true" />}
          <span className="sr-only">{i < index ? '(done)' : i === index ? '(current)' : ''}</span>
        </li>
      ))}
    </ol>
  );
}

type Field = 'displayName' | 'email' | 'password' | 'confirm';

/**
 * First-run wizard: while the server has no account (`setupRequired`), registers the owner (the first account
 * becomes `owner`), then points to libraries, metadata / payment keys and plans.
 */
export function SetupWizard() {
  const system = useSystemInfo();
  const brandName = useBrandName();
  const session = useSession();
  const signUp = useSignUp();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>('welcome');
  const [form, setForm] = useState({ displayName: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const refs = {
    displayName: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };
  // Changing steps unmounts the button that was pressed: focus moves to the new step's title (the account step
  // focuses its first field instead), not back to the top of the page.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stepChanged = useRef(false);
  const goTo = (next: Step) => {
    stepChanged.current = true;
    setStep(next);
  };
  useEffect(() => {
    if (stepChanged.current && step !== 'account') titleRef.current?.focus();
  }, [step]);

  if (system.isPending) return <FullPageSpinner />;
  if (system.isError)
    return (
      <ErrorState error={system.error} onRetry={() => void system.refetch()} retrying={system.isFetching} />
    );

  if (!system.data.setupRequired && step !== 'done' && step !== 'member') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState
          headingLevel={1}
          icon={<Check aria-hidden="true" />}
          title="This server is already set up"
          description={`${system.data.name} already has an owner. Sign in to manage it.`}
          action={
            session.isStaff ? (
              <Button asChild>
                <Link href={routes.admin}>Open the admin dashboard</Link>
              </Button>
            ) : session.isSignedIn ? (
              <Button asChild>
                <Link href={postAuthDestination(session)}>Open {system.data.name}</Link>
              </Button>
            ) : (
              <Button asChild>
                <Link href={routes.login}>Sign in</Link>
              </Button>
            )
          }
        />
      </div>
    );
  }

  const set = (field: Field) => (value: string) => setForm((f) => ({ ...f, [field]: value }));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors<Field>({
      displayName: form.displayName.trim()
        ? form.displayName.trim().length > 60
          ? 'Use at most 60 characters.'
          : null
        : 'Enter your name.',
      email: validateEmail(form.email),
      password: validateNewPassword(form.password),
      confirm: validatePasswordConfirmation(form.password, form.confirm),
    });
    setErrors(found);
    const first = (['displayName', 'email', 'password', 'confirm'] as const).find((key) => found[key]);
    if (first) return refs[first].current?.focus();
    signUp.mutate(
      { email: form.email.trim(), password: form.password, displayName: form.displayName.trim() },
      {
        onSuccess: (me) => {
          // Someone else may have finished the setup a moment earlier: then this is an ordinary member account.
          goTo(me.user.role === 'owner' ? 'done' : 'member');
          void queryClient.invalidateQueries({ queryKey: queryKeys.public.systemInfo() });
        },
        onError: (err) => setErrors(fieldErrors(err)),
      },
    );
  };

  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10 sm:py-16">
      <div className="rounded-2xl border border-border bg-surface/80 p-6 shadow-card backdrop-blur-xl sm:p-10">
        <Stepper current={step} />

        {step === 'welcome' && (
          <section aria-labelledby="setup-title" className="flex flex-col gap-6">
            <Logo className="h-10 self-start" />
            <div className="grid gap-3">
              <h1
                id="setup-title"
                ref={titleRef}
                tabIndex={-1}
                className="outline-none font-display text-3xl font-extrabold tracking-tight"
              >
                Let’s set up your streaming service
              </h1>
              <p className="text-muted">
                <strong className="text-fg">{system.data.name}</strong> is running (version{' '}
                {system.data.version}) but has no owner yet. The account you create now runs this server:
                libraries, plans, members and settings.
              </p>
            </div>
            <Button
              size="lg"
              rightIcon={<ArrowRight aria-hidden="true" />}
              onClick={() => goTo('account')}
              className="self-start"
            >
              Create the owner account
            </Button>
          </section>
        )}

        {step === 'account' && (
          <section aria-labelledby="setup-account-title" className="flex flex-col gap-6">
            <div className="grid gap-2">
              <h1
                id="setup-account-title"
                ref={titleRef}
                tabIndex={-1}
                className="outline-none font-display text-2xl font-extrabold tracking-tight"
              >
                Owner account
              </h1>
              <p className="text-sm text-muted">
                You will sign in with this email. Use a strong password — this account can change everything.
              </p>
            </div>
            {signUp.error && (
              <Alert variant="danger">
                {describeError(signUp.error, { forbidden: 'This server already has an owner.' }).message}
              </Alert>
            )}
            <form noValidate onSubmit={onSubmit} className="grid gap-4" aria-label="Create the owner account">
              <FormField label="Your name" required error={errors.displayName}>
                <Input
                  ref={refs.displayName}
                  autoComplete="name"
                  value={form.displayName}
                  onChange={(e) => set('displayName')(e.target.value)}
                  autoFocus
                />
              </FormField>
              <FormField label="Email" required error={errors.email}>
                <Input
                  ref={refs.email}
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={form.email}
                  onChange={(e) => set('email')(e.target.value)}
                />
              </FormField>
              <FormField label="Password" required description={PASSWORD_HINT} error={errors.password}>
                <PasswordInput
                  ref={refs.password}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => set('password')(e.target.value)}
                />
              </FormField>
              <FormField label="Confirm password" required error={errors.confirm}>
                <PasswordInput
                  ref={refs.confirm}
                  autoComplete="new-password"
                  value={form.confirm}
                  onChange={(e) => set('confirm')(e.target.value)}
                />
              </FormField>
              <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button variant="ghost" onClick={() => goTo('welcome')}>
                  Back
                </Button>
                <Button type="submit" size="lg" loading={signUp.isPending}>
                  Create owner account
                </Button>
              </div>
            </form>
          </section>
        )}

        {step === 'member' && (
          <section aria-labelledby="setup-member-title" className="flex flex-col gap-6" role="status">
            <div className="grid gap-2">
              <h1
                id="setup-member-title"
                ref={titleRef}
                tabIndex={-1}
                className="outline-none font-display text-2xl font-extrabold tracking-tight"
              >
                This server was just set up by someone else
              </h1>
              <p className="text-sm text-muted">
                Another account became the owner a moment before yours was created, so you joined as a member.
                Ask the server owner if you should manage it.
              </p>
            </div>
            <Button asChild size="lg" className="self-start">
              <Link href={postAuthDestination(session)}>Continue</Link>
            </Button>
          </section>
        )}

        {step === 'done' && (
          <section aria-labelledby="setup-done-title" className="flex flex-col gap-6" role="status">
            <div className="grid gap-2">
              <h1
                id="setup-done-title"
                ref={titleRef}
                tabIndex={-1}
                className="outline-none font-display text-2xl font-extrabold tracking-tight"
              >
                You’re the owner. Welcome aboard!
              </h1>
              <p className="text-sm text-muted">
                A few things to do next — you can come back to any of them from the admin dashboard.
              </p>
            </div>
            <ul className="grid gap-3">
              <NextStep
                href={routes.adminLibraries}
                icon={<FolderOpen aria-hidden="true" />}
                title="Add your media libraries"
              >
                Point {brandName} at your movie and TV folders and run the first scan.
              </NextStep>
              <NextStep
                href={routes.adminSettings}
                icon={<KeyRound aria-hidden="true" />}
                title="Connect metadata and payments"
              >
                Add TMDB / TheTVDB keys for artwork and details, and Stripe keys to sell plans.
              </NextStep>
              <NextStep
                href={routes.adminPlans}
                icon={<CreditCard aria-hidden="true" />}
                title="Review plans & pricing"
              >
                Decide what Basic, Standard and Premium include and cost.
              </NextStep>
              <NextStep href={routes.profiles} icon={<Users aria-hidden="true" />} title="Start watching">
                Pick your profile — owners can always watch on their own server.
              </NextStep>
            </ul>
            <Button asChild size="lg" className="self-start">
              <Link href={routes.admin}>Go to the admin dashboard</Link>
            </Button>
          </section>
        )}
      </div>
    </div>
  );
}

function NextStep({
  href,
  icon,
  title,
  children,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        className="focus-ring group flex items-start gap-4 rounded-xl border border-border bg-white/[0.02] p-4 transition-colors hover:border-border-strong hover:bg-white/[0.05]"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary [&_svg]:size-5">
          {icon}
        </span>
        <span className="grid flex-1 gap-0.5">
          <span className="font-semibold text-fg">{title}</span>
          <span className="text-sm text-muted">{children}</span>
        </span>
        <ArrowRight
          className="mt-2 size-4 text-subtle transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}
