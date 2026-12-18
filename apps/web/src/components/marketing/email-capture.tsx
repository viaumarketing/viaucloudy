'use client';

import { useSession, useSystemInfo } from '@vyntrix/app-core';
import { ArrowRight, Ticket } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { postAuthDestination } from '@/components/guards/rules';
import { Button, Skeleton } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes, withParams } from '@/lib/routes';
import { validateEmail } from '@/lib/validation';

/** `/signup?email=…` for the email typed on the landing page (trimmed). */
export const signupWithEmailHref = (email: string) => withParams(routes.signup, { email: email.trim() });

export interface EmailCaptureProps {
  /** Visible lead-in above the field. */
  lead?: string;
  align?: 'center' | 'start';
  className?: string;
}

/**
 * "Enter your email → Get started": hands the address to the sign-up form. Signed-in visitors get a button into
 * the app (or to "waiting for access" / profiles, wherever they need to go next) instead. While sign-ups are
 * closed (the default: people join with invite links) it offers to sign in and explains how to join.
 */
export function EmailCapture({ lead, align = 'center', className }: EmailCaptureProps) {
  const session = useSession();
  const system = useSystemInfo();
  const brandName = useBrandName();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const messageId = useId();

  if (session.isLoading || (!session.isSignedIn && system.isPending)) {
    return (
      <div className={cn('flex w-full max-w-xl flex-col gap-3', align === 'center' && 'items-center', className)}>
        {lead && <Skeleton className="h-5 w-64" />}
        <Skeleton className="h-14 w-full rounded-lg" />
      </div>
    );
  }

  if (session.isSignedIn) {
    const who = session.user?.displayName ?? session.user?.email;
    return (
      <div className={cn('flex flex-col gap-3', align === 'center' ? 'items-center' : 'items-start', className)}>
        {who && <p className="text-sm text-muted">Welcome back, {who}.</p>}
        <Button asChild size="xl">
          <Link href={postAuthDestination(session)}>
            Open {brandName}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    );
  }

  if (system.data && !system.data.registrationOpen && !system.data.setupRequired) {
    return (
      <div className={cn('flex flex-col gap-3', align === 'center' ? 'items-center text-center' : 'items-start', className)}>
        <Button asChild size="xl">
          <Link href={routes.login}>
            Sign in
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        <p className="flex max-w-md items-start gap-2 text-sm text-muted">
          <Ticket className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>New here? Open the invite link the server owner sent you to create your account.</span>
        </p>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const problem = validateEmail(email);
    setError(problem);
    if (problem) return inputRef.current?.focus();
    router.push(signupWithEmailHref(email));
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Get started"
      className={cn('flex w-full max-w-xl flex-col gap-3', align === 'center' && 'items-center text-center', className)}
    >
      {lead && (
        <label htmlFor={inputId} className="text-base text-muted sm:text-lg">
          {lead}
        </label>
      )}
      <div className="flex w-full flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          id={inputId}
          type="email"
          name="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Email address"
          aria-label={lead ? undefined : 'Email address'}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? messageId : undefined}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            if (error) setError(null);
          }}
          className={cn(
            'h-14 w-full min-w-0 shrink-0 rounded-lg border sm:flex-1 bg-bg/70 px-4 text-base text-fg backdrop-blur placeholder:text-subtle',
            'transition-colors hover:border-white/30 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus/60',
            error ? 'border-danger/80' : 'border-border-strong',
          )}
        />
        <Button type="submit" size="xl" className="sm:px-7" rightIcon={<ArrowRight aria-hidden="true" />}>
          Get started
        </Button>
      </div>
      {error && (
        <p id={messageId} role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
