'use client';

import { useSession, useSessionStore } from '@vyntrix/app-core';
import { ShieldBan, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, EmptyState, ErrorState, FullPageSpinner } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { routes, safeNext, withParams } from '@/lib/routes';
import { useRestrictedProfileRefusal } from './restricted-refusal';
import { decide, postAuthDestination, watchHome, type ForbiddenReason, type Requirement } from './rules';

const currentPath = (pathname: string) =>
  typeof window === 'undefined' ? pathname : `${pathname}${window.location.search}`;

export interface GuardProps {
  require: Requirement;
  children: ReactNode;
  /** Shown while the session is restored or a redirect is under way. */
  fallback?: ReactNode;
  /**
   * The surrounding layout already renders the page's `<main>` (storefront pages): the forbidden / offline
   * screens then render without a landmark of their own instead of nesting a second `<main id="main">`.
   */
  embedded?: boolean;
  /**
   * Heading level of the forbidden / offline notice. 1 (default): the notice stands in for the whole page (it
   * replaces the account pages' frame, the admin dashboard, …), so it is the page's h1. 2 when the page renders its
   * own h1 outside the guard (/activate).
   */
  headingLevel?: 1 | 2;
}

/**
 * Client-side route guard (the access token lives in memory, so the server cannot see the session). Renders
 * children only when `decide()` allows; otherwise redirects (replace), or shows a forbidden / offline state.
 */
export function Guard({ require, children, fallback, embedded = false, headingLevel = 1 }: GuardProps) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  // Signing out on this page goes home; opening it after signing out (elsewhere, earlier) asks to sign in.
  const sawSignedIn = useRef(false);
  // The admin API may refuse this profile even when the page cannot tell (see useRestrictedProfileRefusal).
  const refused = useRestrictedProfileRefusal(require === 'staff', session.profileId);
  const decided = decide(require, session, pathname);
  const decision: typeof decided =
    decided.type === 'allow' && refused ? { type: 'forbidden', reason: 'restricted_profile' } : decided;
  const redirecting = decision.type === 'redirect';

  useEffect(() => {
    if (session.isSignedIn) sawSignedIn.current = true;
  }, [session.isSignedIn]);

  useEffect(() => {
    if (!redirecting) return;
    // Recompute with the query string so `next` brings the user back to exactly this page.
    const fresh = decide(require, session, currentPath(pathname), { signedOutToHome: sawSignedIn.current });
    if (fresh.type === 'redirect') router.replace(fresh.to);
  }, [redirecting, require, session, pathname, router]);

  if (decision.type === 'allow') return <>{children}</>;
  if (decision.type === 'forbidden') {
    return (
      <StatusScreen embedded={embedded}>
        <Forbidden reason={decision.reason} headingLevel={headingLevel} path={pathname} />
      </StatusScreen>
    );
  }
  if (decision.type === 'unavailable') {
    return (
      <StatusScreen embedded={embedded}>
        <ServerUnavailable error={decision.error} headingLevel={headingLevel} />
      </StatusScreen>
    );
  }
  return <>{fallback ?? <FullPageSpinner />}</>;
}

function StatusScreen({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  const className = 'mx-auto grid w-full max-w-lg place-items-center px-6';
  if (embedded) return <div className={`${className} min-h-[60dvh]`}>{children}</div>;
  return (
    <main id="main" className={`${className} min-h-dvh`}>
      {children}
    </main>
  );
}

function Forbidden({ reason, headingLevel, path }: { reason: ForbiddenReason; headingLevel: 1 | 2; path: string }) {
  const { isKidsProfile, isRestrictedProfile } = useSession();
  const brandName = useBrandName();
  return (
    <>
      {reason === 'restricted_profile' ? (
        <EmptyState
          size="lg"
          headingLevel={headingLevel}
          icon={<UserRound aria-hidden="true" />}
          title="Switch to a grown-up profile"
          description={
            isRestrictedProfile
              ? 'The admin dashboard is not available on a kids or teen profile. Switch to another profile first.'
              : // Refused by the server only, even after re-reading the session (see useRestrictedProfileRefusal).
                'The admin dashboard is not available on this profile right now: it was locked or restricted on another device. Choose a profile again to continue.'
          }
          // Back to this page once a grown-up profile is picked.
          action={
            <Button asChild>
              <Link href={withParams(routes.profiles, { next: safeNext(currentPath(path)) })}>Switch profile</Link>
            </Button>
          }
        />
      ) : (
        <EmptyState
          size="lg"
          headingLevel={headingLevel}
          icon={<ShieldBan aria-hidden="true" />}
          title="Admins only"
          description={`This area is for the people who run ${brandName}. Ask the server owner if you need access.`}
          action={
            <Button asChild variant="secondary">
              <Link href={watchHome(isKidsProfile)}>Back to {brandName}</Link>
            </Button>
          }
        />
      )}
    </>
  );
}

function ServerUnavailable({ error, headingLevel }: { error: unknown; headingLevel: 1 | 2 }) {
  const store = useSessionStore();
  const brandName = useBrandName();
  const [retrying, setRetrying] = useState(false);
  return (
    <ErrorState
        size="lg"
        headingLevel={headingLevel}
        error={error}
        title="Can’t reach the server"
        description={`${brandName} could not restore your session because the server did not answer. Check your connection and try again.`}
        retrying={retrying}
        onRetry={() => {
          setRetrying(true);
          void store.bootstrap().finally(() => setRetrying(false));
        }}
      />
  );
}

export interface GuestOnlyProps {
  /** Where to continue after signing in (validated). */
  next?: string | null;
  /**
   * New account: the "waiting for access" page greets with a welcome notice — only when the account was created on this page
   * (someone already signed in who opens the sign-up page is not new).
   */
  welcome?: boolean;
  children: ReactNode;
}

/**
 * Sign-in / sign-up pages: once the session is signed in (already, or by the form on this page), continue to
 * the destination (`next`, else "waiting for access" / profiles / browse).
 */
export function GuestOnly({ next, welcome, children }: GuestOnlyProps) {
  const session = useSession();
  const router = useRouter();
  const [sawSignedOut, setSawSignedOut] = useState(false);
  if (session.status === 'signedOut' && !sawSignedOut) setSawSignedOut(true);
  const destination = session.isSignedIn
    ? postAuthDestination(session, next, { welcome: welcome && sawSignedOut })
    : null;

  useEffect(() => {
    if (destination) router.replace(destination);
  }, [destination, router]);

  if (session.isLoading || destination) return <FullPageSpinner />;
  return <>{children}</>;
}
