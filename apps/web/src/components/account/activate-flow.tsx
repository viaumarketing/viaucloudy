'use client';

import {
  formatPlatform,
  queryKeys,
  useApproveDeviceCode,
  useDeviceCodeInfo,
  useSession,
} from '@viaucloudy/app-core';
import { ApiError } from '@viaucloudy/api-client';
import type { DeviceCodeInfo } from '@viaucloudy/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Clock, ShieldX, Tv, UserRound } from 'lucide-react';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Alert, Button, EmptyState, ErrorState, Spinner } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes, withParams } from '@/lib/routes';
import {
  caretAfterFormat,
  formatCountdown,
  formatUserCode,
  isCompleteUserCode,
  USER_CODE_LENGTH,
} from './activate-code';
import { PlatformIcon } from './platform-icon';

type Outcome = { kind: 'approved' | 'denied'; device: DeviceCodeInfo };

const INVALID_CODE =
  'That code didn’t work. It may have expired or already been used. Check the code on your TV (or get a new one there) and try again.';

/** Unknown, expired, already used or another account's code: the API answers 404 for all of them. */
const isGoneError = (error: unknown) => error instanceof ApiError && error.status === 404;

/**
 * Removes `?code=` from the address once that code has been used up (approved, denied, rejected or replaced), so a
 * reload or a bookmark does not look up a dead code again and greet the user with an error.
 */
export function forgetCodeInUrl() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('code')) return;
    url.searchParams.delete('code');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // history unavailable: nothing to tidy up
  }
}

/** Seconds until `iso`, ticking every second while `active`. */
function useSecondsLeft(iso: string | null, active: boolean): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !iso) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, iso]);
  if (!iso) return null;
  const end = new Date(iso).getTime();
  return Number.isFinite(end) ? Math.max(0, Math.round((end - now) / 1000)) : null;
}

export interface ActivateFlowProps {
  /** Code from the TV's link / QR code (`/activate?code=…`), already validated. */
  initialCode?: string | null;
}

const ACTIVATE_FORBIDDEN =
  'Signing in other devices is not available on a restricted profile. Switch to another profile first.';

/** TV sign-in: enter the code shown on the TV, check which device asks, then approve or deny it. */
export function ActivateFlow({ initialCode = null }: ActivateFlowProps) {
  const session = useSession();
  const brandName = useBrandName();
  const queryClient = useQueryClient();
  const approve = useApproveDeviceCode();
  const [code, setCode] = useState(initialCode ?? '');
  const [submitted, setSubmitted] = useState<string | null>(initialCode);
  const [formError, setFormError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const inputId = useId();
  const helpId = useId();

  // Kids and teen (below 18+) profiles cannot sign other devices in (the API answers 403).
  const restricted = session.isRestrictedProfile;
  const info = useDeviceCodeInfo(submitted, { enabled: !restricted && !outcome });
  const secondsLeft = useSecondsLeft(info.data?.expiresAt ?? null, !!info.data && !outcome);
  const expired = secondsLeft === 0;

  // Keep the caret where the user was typing after the dash is inserted / removed.
  useEffect(() => {
    if (caret.current === null || !inputRef.current) return;
    inputRef.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [code]);

  // A code that does not exist (any more) sends the user back to the field with an explanation.
  const gone = !!submitted && info.isError && isGoneError(info.error);
  useEffect(() => {
    if (!gone) return;
    forgetCodeInUrl();
    setFormError(INVALID_CODE);
    setSubmitted(null);
    inputRef.current?.focus();
  }, [gone]);

  const reset = (message: string | null = null) => {
    forgetCodeInUrl();
    if (submitted) queryClient.removeQueries({ queryKey: queryKeys.account.deviceCode(submitted) });
    approve.reset();
    setSubmitted(null);
    setOutcome(null);
    setFormError(message);
    setCode('');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    caret.current = caretAfterFormat(raw, event.target.selectionStart ?? raw.length);
    setCode(formatUserCode(raw));
    setFormError(null);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!isCompleteUserCode(code)) {
      setFormError(`Enter all ${USER_CODE_LENGTH} characters of the code shown on your TV.`);
      inputRef.current?.focus();
      return;
    }
    // Asking again for the same code looks it up again (it may have expired meanwhile).
    queryClient.removeQueries({ queryKey: queryKeys.account.deviceCode(code) });
    setFormError(null);
    setSubmitted(code);
  };

  const decide = (approved: boolean) => {
    const device = info.data;
    if (!device) return;
    approve.mutate(
      { userCode: device.userCode, approve: approved },
      {
        onSuccess: () => {
          forgetCodeInUrl();
          setOutcome({ kind: approved ? 'approved' : 'denied', device });
        },
        onError: (error) => {
          if (isGoneError(error)) reset(INVALID_CODE);
        },
      },
    );
  };

  if (restricted) {
    const next = withParams(routes.activate, { code: submitted ?? (code || null) });
    return (
      <Panel>
        <EmptyState
          icon={<UserRound aria-hidden="true" />}
          title="Switch to a grown-up profile"
          description="Signing in a TV adds a device to the whole account, so it isn’t available on a kids or teen profile. Switch to another profile first."
          action={
            <Button asChild>
              <Link href={withParams(routes.profiles, { next })}>Switch profile</Link>
            </Button>
          }
        />
      </Panel>
    );
  }

  if (outcome) {
    const approved = outcome.kind === 'approved';
    return (
      <Panel>
        <div className="flex flex-col items-center gap-4 py-4 text-center" role="status">
          <span
            className={cn(
              'flex size-16 items-center justify-center rounded-2xl ring-1 [&_svg]:size-8',
              approved ? 'bg-success/12 text-success ring-success/30' : 'bg-white/6 text-muted ring-border',
            )}
            aria-hidden="true"
          >
            {approved ? <CircleCheck /> : <ShieldX />}
          </span>
          <h2 className="font-display text-2xl font-bold text-fg">
            {approved ? 'Your TV is signed in' : 'Sign-in denied'}
          </h2>
          <p className="max-w-sm text-sm text-muted">
            {approved ? (
              <>
                <strong className="font-semibold text-fg">{outcome.device.deviceName}</strong> will continue
                in a few seconds. You can sign it out at any time in Devices.
              </>
            ) : (
              <>
                <strong className="font-semibold text-fg">{outcome.device.deviceName}</strong> was not signed
                in. If you didn’t start this yourself, there is nothing else to do.
              </>
            )}
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Button asChild variant={approved ? 'primary' : 'secondary'}>
              <Link href={routes.accountDevices}>Manage devices</Link>
            </Button>
            <Button variant="ghost" onClick={() => reset()}>
              Activate another device
            </Button>
          </div>
        </div>
      </Panel>
    );
  }

  if (submitted && info.isPending) {
    return (
      <Panel>
        <div className="flex flex-col items-center gap-3 py-10 text-primary">
          <Spinner size="lg" label="Looking up the code" />
          <p className="text-sm text-muted">Checking code {submitted}…</p>
        </div>
      </Panel>
    );
  }

  if (submitted && info.isError && !gone) {
    return (
      <Panel>
        <ErrorState
          error={info.error}
          title="We couldn’t check that code"
          onRetry={() => void info.refetch()}
          retrying={info.isFetching}
          action={
            <Button variant="ghost" onClick={() => reset()}>
              Enter another code
            </Button>
          }
        />
      </Panel>
    );
  }

  if (submitted && info.data) {
    const device = info.data;
    const failure =
      approve.error && !isGoneError(approve.error)
        ? describeError(approve.error, { forbidden: ACTIVATE_FORBIDDEN }).message
        : null;
    return (
      <Panel>
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <PlatformIcon platform={device.platform} size="lg" />
            <div className="min-w-0">
              <p className="text-xs font-semibold tracking-wide text-subtle uppercase">
                {formatPlatform(device.platform)}
              </p>
              <h2 className="truncate font-display text-xl font-bold text-fg sm:text-2xl">
                {device.deviceName}
              </h2>
              <p className="font-mono text-sm tracking-widest text-muted">{device.userCode}</p>
            </div>
          </div>
          <p className="text-sm text-muted">
            This device wants to sign in to {brandName} as{' '}
            <strong className="font-semibold [overflow-wrap:anywhere] text-fg">{session.user?.email}</strong>. It will be
            able to watch on your account and choose a profile. Only approve it if you started the sign-in on
            your own screen.
          </p>
          {expired ? (
            <Alert
              variant="warning"
              title="This code has expired"
              action={
                <Button size="sm" variant="secondary" onClick={() => reset()}>
                  Enter a new code
                </Button>
              }
            >
              Get a new code on your TV and enter it here.
            </Alert>
          ) : (
            secondsLeft !== null && (
              <p className="flex items-center gap-2 text-sm text-muted">
                <Clock className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  Code expires in{' '}
                  <span className="font-semibold text-fg tabular-nums">{formatCountdown(secondsLeft)}</span>
                </span>
              </p>
            )
          )}
          {failure && <Alert variant="danger">{failure}</Alert>}
          <div className="flex flex-col gap-2 sm:flex-row-reverse sm:justify-start">
            <Button
              size="lg"
              onClick={() => decide(true)}
              loading={approve.isPending && approve.variables?.approve === true}
              disabled={expired || approve.isPending}
            >
              Approve sign-in
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => decide(false)}
              loading={approve.isPending && approve.variables?.approve === false}
              disabled={expired || approve.isPending}
            >
              Deny
            </Button>
            <Button size="lg" variant="ghost" onClick={() => reset()} disabled={approve.isPending}>
              Wrong code?
            </Button>
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5" aria-label="Enter TV code">
        <div className="flex flex-col gap-2">
          <label htmlFor={inputId} className="text-sm font-medium text-fg">
            Code shown on your TV
          </label>
          <input
            ref={inputRef}
            id={inputId}
            name="code"
            value={code}
            onChange={onChange}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            maxLength={USER_CODE_LENGTH + 12}
            placeholder="XXXX-XXXX"
            autoFocus
            aria-invalid={formError ? true : undefined}
            aria-describedby={helpId}
            className={cn(
              'h-16 w-full rounded-xl border bg-white/[0.04] px-4 text-center font-mono text-3xl font-bold tracking-[0.3em] text-fg uppercase placeholder:text-white/20 sm:text-4xl',
              'transition-colors hover:border-white/25 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus/60',
              formError ? 'border-danger/80' : 'border-border-strong',
            )}
          />
          <p id={helpId} className={cn('text-sm', formError ? 'font-medium text-danger' : 'text-muted')}>
            {formError ?? 'Letters and numbers, as shown on the TV screen. Dashes and spaces are optional.'}
          </p>
        </div>
        <Button type="submit" size="lg" fullWidth disabled={!code}>
          Continue
        </Button>
      </form>
    </Panel>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-surface/80 p-6 shadow-card backdrop-blur-xl sm:p-8">
      {children}
    </div>
  );
}

/** Page heading of /activate (shared by the page and its loading state). */
export function ActivateHeading() {
  const brandName = useBrandName();
  return (
    <div className="mb-6 flex flex-col items-center gap-3 text-center">
      <span
        className="flex size-14 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-primary/25 [&_svg]:size-7"
        aria-hidden="true"
      >
        <Tv />
      </span>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">
        Sign in on your TV
      </h1>
      <p className="max-w-md text-sm text-muted sm:text-base">
        Open {brandName} on your TV, choose “Sign in with a code”, and enter the code it shows.
      </p>
    </div>
  );
}
