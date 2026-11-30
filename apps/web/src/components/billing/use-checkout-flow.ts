'use client';

import { errorCode, useBillingPortal, useCheckout } from '@viaucloudy/app-core';
import type { Plan } from '@viaucloudy/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes, safeNext, withParams } from '@/lib/routes';
import { navigateExternal } from './navigate';
import { isFreePlan } from './plan-logic';

const NEXT_KEY = 'viaucloudy.checkout-next';

/** Where to continue after a completed checkout (Stripe's return URL is fixed, so it is kept in the tab). */
export function rememberCheckoutNext(next: string | null | undefined) {
  try {
    const target = safeNext(next);
    if (target) window.sessionStorage.setItem(NEXT_KEY, target);
    else window.sessionStorage.removeItem(NEXT_KEY);
  } catch {
    // storage blocked: the success page falls back to "Who's watching?"
  }
}

/** Reads (and forgets) the destination saved by `rememberCheckoutNext`. */
export function takeCheckoutNext(): string | null {
  try {
    const value = window.sessionStorage.getItem(NEXT_KEY);
    window.sessionStorage.removeItem(NEXT_KEY);
    return safeNext(value);
  } catch {
    return null;
  }
}

/**
 * Runs `reset` when the page comes back from the back/forward cache (Back from Stripe's page): the tab's state is
 * restored as it was when it left, i.e. with the "redirecting" spinner still on and every plan button disabled.
 */
export function useRestoredFromCache(reset: () => void) {
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [reset]);
}

const CHECKOUT_ERRORS = {
  conflict:
    'Your account already has a plan. Manage it from your account page, or change plans there instead.',
  forbidden: 'Plans can only be changed from a grown-up profile.',
  not_found: 'That plan is no longer available. Pick another one.',
};

export interface CheckoutFlow {
  /** Starts checkout for `plan`: Stripe for paid plans, at once for free plans. */
  start: (plan: Plan) => void;
  /** The plan whose checkout is starting (button spinner), also while the browser leaves for Stripe. */
  pendingPlanId: string | null;
  /** Set when the server answered `billing_not_configured` (payments were switched off meanwhile). */
  unavailablePlan: Plan | null;
  dismissUnavailable: () => void;
}

export function useCheckoutFlow({ next }: { next?: string | null } = {}): CheckoutFlow {
  const checkout = useCheckout();
  const router = useRouter();
  const { error: toastError } = useToast();
  const [redirecting, setRedirecting] = useState<string | null>(null);
  const [unavailablePlan, setUnavailablePlan] = useState<Plan | null>(null);
  const { reset } = checkout;
  useRestoredFromCache(
    useCallback(() => {
      setRedirecting(null);
      reset();
    }, [reset]),
  );

  const start = useCallback(
    (plan: Plan) => {
      checkout.mutate(plan.id, {
        onSuccess: ({ url }) => {
          rememberCheckoutNext(next);
          setRedirecting(plan.id);
          // Free plans are active already (the API answers with the account page): confirm and continue.
          if (isFreePlan(plan)) router.push(withParams(routes.checkoutSuccess, { plan: plan.slug }));
          else navigateExternal(url);
        },
        onError: (error) => {
          if (errorCode(error) === 'billing_not_configured') return setUnavailablePlan(plan);
          toastError('Checkout didn’t start', describeError(error, CHECKOUT_ERRORS).message);
        },
      });
    },
    [checkout, next, router, toastError],
  );

  return {
    start,
    pendingPlanId: redirecting ?? (checkout.isPending ? (checkout.variables ?? null) : null),
    unavailablePlan,
    dismissUnavailable: () => setUnavailablePlan(null),
  };
}

const PORTAL_ERRORS = {
  conflict: 'There is no card payment set up for this account yet, so there is nothing to manage online.',
  forbidden: 'Billing can only be managed from a grown-up profile.',
  billing_not_configured: 'Online payments are switched off on this server right now.',
};

/** Opens the Stripe Billing Portal (payment method, invoices, receipts). */
export function useBillingPortalFlow() {
  const portal = useBillingPortal();
  const { error: toastError } = useToast();
  const [redirecting, setRedirecting] = useState(false);
  const { reset } = portal;
  useRestoredFromCache(
    useCallback(() => {
      setRedirecting(false);
      reset();
    }, [reset]),
  );
  const open = useCallback(() => {
    portal.mutate(undefined, {
      onSuccess: ({ url }) => {
        setRedirecting(true);
        navigateExternal(url);
      },
      onError: (error) =>
        toastError('Billing page didn’t open', describeError(error, PORTAL_ERRORS).message),
    });
  }, [portal, toastError]);
  return { open, pending: portal.isPending || redirecting };
}
