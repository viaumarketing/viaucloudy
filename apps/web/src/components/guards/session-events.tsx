'use client';

import { useSessionState } from '@viaucloudy/app-core';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui';
import { AUTH_PAGES, loginHref } from '@/lib/routes';

const EXPIRED_TOAST = 'session-expired';

/**
 * Reacts to session transitions app-wide. When a signed-in session expires (refresh rejected), the user is told
 * and offered to sign in again (back to this page); protected routes redirect on their own via <Guard>.
 */
export function SessionEvents() {
  const state = useSessionState();
  const pathname = usePathname();
  const router = useRouter();
  const { toast, dismiss } = useToast();
  const previous = useRef(state.status);

  useEffect(() => {
    const was = previous.current;
    previous.current = state.status;
    if (was !== 'signedIn' || state.status !== 'signedOut' || state.reason !== 'expired') return;
    if (AUTH_PAGES.includes(pathname)) return;
    const next = `${pathname}${window.location.search}`;
    toast({
      id: EXPIRED_TOAST,
      variant: 'warning',
      title: 'Your session expired',
      description: 'Sign in again to continue.',
      duration: 10_000,
      action: { label: 'Sign in', onClick: () => router.push(loginHref(next, 'session_expired')) },
    });
  }, [state, pathname, router, toast]);

  // A guard already brought the user to the sign-in page (which explains the expiry): drop the duplicate.
  const onAuthPage = AUTH_PAGES.includes(pathname);
  useEffect(() => {
    if (onAuthPage) dismiss(EXPIRED_TOAST);
  }, [onAuthPage, dismiss]);

  return null;
}
