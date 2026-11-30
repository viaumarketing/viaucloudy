'use client';

import { formatDate, useSession, useSessionStore, useSubscription } from '@viaucloudy/app-core';
import { CircleCheck, CircleSlash, Clock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ErrorState, Spinner } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { isWatchPath, routes, withParams } from '@/lib/routes';
import { liveSubscription } from './plan-logic';
import { takeCheckoutNext } from './use-checkout-flow';

/** How often the success page asks whether Stripe's webhook has activated the subscription. */
export const CHECKOUT_POLL_MS = 2000;
/** After this long without an active subscription the page says so (and keeps a manual "check again"). */
export const CHECKOUT_PATIENCE_MS = 45_000;
/** Pause on the confirmation before moving on to "Who's watching?". */
export const CHECKOUT_CONTINUE_MS = 4000;

/** Where a completed checkout continues: a saved non-streaming page (e.g. TV activation), else the profiles. */
export function checkoutDestination(savedNext: string | null): string {
  if (savedNext && !isWatchPath(savedNext)) return savedNext;
  return withParams(routes.profiles, { next: savedNext });
}

function ResultPanel({ tone, icon, children }: { tone: 'success' | 'neutral'; icon: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-5 px-4 py-16 text-center sm:py-24">
      <span
        aria-hidden="true"
        className={cn(
          'flex size-16 items-center justify-center rounded-2xl ring-1 [&_svg]:size-8',
          tone === 'success' ? 'bg-success/12 text-success ring-success/30' : 'bg-white/6 text-muted ring-border',
        )}
      >
        {icon}
      </span>
      {children}
    </div>
  );
}

/**
 * Back from Stripe Checkout (or a free plan that started at once): waits until the subscription is active — the
 * webhook may land a few seconds after the redirect — refreshes the session's entitlements and continues to
 * "Who's watching?".
 */
export function CheckoutSuccess() {
  const session = useSession();
  const store = useSessionStore();
  const brandName = useBrandName();
  const router = useRouter();
  const [startedAt] = useState(() => Date.now());
  const [slow, setSlow] = useState(false);
  const [destination] = useState(() => checkoutDestination(takeCheckoutNext()));
  const subscription = useSubscription({
    refetchInterval: (query) => (liveSubscription(query.state.data) ? false : CHECKOUT_POLL_MS),
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
  const live = liveSubscription(subscription.data);
  const refreshed = useRef(false);
  const [ready, setReady] = useState(false);

  // Entitlements live in `me`: refresh it once the subscription is active, then move on.
  useEffect(() => {
    if (!live || refreshed.current) return;
    refreshed.current = true;
    void store.refreshMe().finally(() => setReady(true));
  }, [live, store]);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => router.replace(destination), CHECKOUT_CONTINUE_MS);
    return () => clearTimeout(timer);
  }, [ready, destination, router]);

  useEffect(() => {
    if (live) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, startedAt + CHECKOUT_PATIENCE_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [live, startedAt]);

  if (subscription.isError && !live) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-16 sm:py-24">
        <ErrorState
          error={subscription.error}
          title="We couldn’t check your subscription"
          onRetry={() => void subscription.refetch()}
          retrying={subscription.isFetching}
          action={
            <Button asChild variant="ghost">
              <Link href={routes.account}>Go to your account</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (live) {
    const name = session.user?.displayName;
    const trialEnd = live.status === 'trialing' && live.trialEnd ? formatDate(live.trialEnd) : null;
    return (
      <ResultPanel tone="success" icon={<CircleCheck />}>
        <div role="status" className="flex flex-col items-center gap-3">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">
            {name ? `You’re all set, ${name}` : 'You’re all set'}
          </h1>
          <p className="max-w-md text-base text-muted">
            Your <strong className="font-semibold text-fg">{live.plan.name}</strong> plan is active
            {trialEnd ? <>, with a free trial until {trialEnd}</> : null}. Welcome to {brandName}.
          </p>
          <p className="text-sm text-subtle">{ready ? 'Taking you to your profiles…' : 'Getting things ready…'}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild size="lg">
            <Link href={destination} replace>
              Choose who’s watching
            </Link>
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={routes.account}>View your account</Link>
          </Button>
        </div>
      </ResultPanel>
    );
  }

  // Owners and admins watch without a plan: there is nothing to wait for unless they really bought one (the poll
  // keeps running quietly, so a subscription that does arrive still shows up).
  if (session.isStaff && subscription.isSuccess) {
    return (
      <ResultPanel tone="neutral" icon={<CircleCheck />}>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">No plan needed</h1>
        <p className="max-w-md text-base text-muted">
          You run {brandName}, so you can watch everything without a plan. Plans are what your members subscribe
          to.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild size="lg">
            <Link href={destination} replace>
              Choose who’s watching
            </Link>
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={routes.adminPlans}>Manage plans</Link>
          </Button>
        </div>
      </ResultPanel>
    );
  }

  if (slow) {
    return (
      <ResultPanel tone="neutral" icon={<Clock />}>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">
          Still confirming your payment
        </h1>
        <p className="max-w-md text-base text-muted">
          This is taking longer than usual. Your plan starts as soon as the payment is confirmed — you don’t
          need to pay again. We’ll keep checking.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="lg" variant="secondary" onClick={() => void subscription.refetch()} loading={subscription.isFetching}>
            Check again
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={routes.account}>Go to your account</Link>
          </Button>
        </div>
      </ResultPanel>
    );
  }

  return (
    <ResultPanel tone="neutral" icon={<Spinner size="lg" label={null} className="text-primary" />}>
      <div role="status" className="flex flex-col items-center gap-3">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">
          Confirming your subscription…
        </h1>
        <p className="max-w-md text-base text-muted">This usually takes a few seconds. Please keep this page open.</p>
      </div>
    </ResultPanel>
  );
}

/** Stripe Checkout was left without paying. */
export function CheckoutCancelled() {
  const session = useSession();
  return (
    <ResultPanel tone="neutral" icon={<CircleSlash />}>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">Checkout cancelled</h1>
      <p className="max-w-md text-base text-muted">
        No payment was taken and nothing on your account has changed. Whenever you’re ready, pick a plan
        again — or compare them first.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild size="lg">
          <Link href={routes.plans}>Back to plans</Link>
        </Button>
        {session.isSignedIn ? (
          <Button asChild size="lg" variant="ghost">
            <Link href={routes.account}>Go to your account</Link>
          </Button>
        ) : (
          <Button asChild size="lg" variant="ghost">
            <Link href={`${routes.help}#billing`}>Billing help</Link>
          </Button>
        )}
      </div>
    </ResultPanel>
  );
}
