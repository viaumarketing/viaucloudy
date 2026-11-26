'use client';

import { useSession, useSessionStore } from '@viaucloudy/app-core';
import { ShieldBan, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, EmptyState, ErrorState, FullPageSpinner } from '@/components/ui';
import { routes } from '@/lib/routes';
import { decide, postAuthDestination, watchHome, type ForbiddenReason, type Requirement } from './rules';

const currentPath = (pathname: string) =>
  typeof window === 'undefined' ? pathname : `${pathname}${window.location.search}`;

export interface GuardProps {
  require: Requirement;
  children: ReactNode;
  /** Shown while the session is restored or a redirect is under way. */
  fallback?: ReactNode;
}

/**
 * Client-side route guard (the access token lives in memory, so the server cannot see the session). Renders
 * children only when `decide()` allows; otherwise redirects (replace), or shows a forbidden / offline state.
 */
export function Guard({ require, children, fallback }: GuardProps) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const decision = decide(require, session, pathname);
  const target = decision.type === 'redirect' ? decision.to : null;

  useEffect(() => {
    if (!target) return;
    // Recompute with the query string so `next` brings the user back to exactly this page.
    const fresh = decide(require, session, currentPath(pathname));
    router.replace(fresh.type === 'redirect' ? fresh.to : target);
  }, [target, require, session, pathname, router]);

  if (decision.type === 'allow') return <>{children}</>;
  if (decision.type === 'forbidden') return <Forbidden reason={decision.reason} />;
  if (decision.type === 'unavailable') return <ServerUnavailable error={decision.error} />;
  return <>{fallback ?? <FullPageSpinner />}</>;
}

function Forbidden({ reason }: { reason: ForbiddenReason }) {
  const { isKidsProfile } = useSession();
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-lg place-items-center px-6">
      {reason === 'kids_profile' ? (
        <EmptyState
          size="lg"
          icon={<UserRound aria-hidden="true" />}
          title="Switch to a grown-up profile"
          description="The admin dashboard is not available from a kids profile."
          action={
            <Button asChild>
              <Link href={routes.profiles}>Switch profile</Link>
            </Button>
          }
        />
      ) : (
        <EmptyState
          size="lg"
          icon={<ShieldBan aria-hidden="true" />}
          title="Admins only"
          description="This area is for the people who run this ViauCloudy server. Ask the server owner if you need access."
          action={
            <Button asChild variant="secondary">
              <Link href={watchHome(isKidsProfile)}>Back to ViauCloudy</Link>
            </Button>
          }
        />
      )}
    </main>
  );
}

function ServerUnavailable({ error }: { error: unknown }) {
  const store = useSessionStore();
  const [retrying, setRetrying] = useState(false);
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-lg place-items-center px-6">
      <ErrorState
        size="lg"
        error={error}
        title="Can’t reach the server"
        description="ViauCloudy could not restore your session because the server did not answer. Check your connection and try again."
        retrying={retrying}
        onRetry={() => {
          setRetrying(true);
          void store.bootstrap().finally(() => setRetrying(false));
        }}
      />
    </main>
  );
}

export interface GuestOnlyProps {
  /** Where to continue after signing in (validated). */
  next?: string | null;
  /** New account: plan page greets with a welcome notice. */
  welcome?: boolean;
  children: ReactNode;
}

/**
 * Sign-in / sign-up pages: once the session is signed in (already, or by the form on this page), continue to
 * the destination (`next`, else plans / profiles / browse).
 */
export function GuestOnly({ next, welcome, children }: GuestOnlyProps) {
  const session = useSession();
  const router = useRouter();
  const destination = session.isSignedIn ? postAuthDestination(session, next, { welcome }) : null;

  useEffect(() => {
    if (destination) router.replace(destination);
  }, [destination, router]);

  if (session.isLoading || destination) return <FullPageSpinner />;
  return <>{children}</>;
}
