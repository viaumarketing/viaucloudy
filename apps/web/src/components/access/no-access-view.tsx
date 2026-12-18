'use client';

import { useSession, useSessionStore } from '@vyntrix/app-core';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { NoticeBanner } from '@/components/auth/notice-banner';
import { postAuthDestination } from '@/components/guards/rules';
import { Button, useToast } from '@/components/ui';
import { routes, withParams, type Notice } from '@/lib/routes';
import { SwitchToGrownUp } from './access-card';
import { ContactOwner } from './owner-contact';
import { RedeemInviteForm } from './redeem-invite-form';

export interface NoAccessViewProps {
  /** Why a guard sent the user here (`?notice=`). */
  notice?: Notice | null;
  /** Where to continue once the account has access (`?next=`, validated). */
  next?: string | null;
}

/**
 * `/no-access`: signed in, but the account has no access level. The owner gives one (Admin › Users) or the
 * person uses an invite link; "Check again" picks up access given meanwhile.
 */
export function NoAccessView({ notice = null, next = null }: NoAccessViewProps) {
  const session = useSession();
  const store = useSessionStore();
  const router = useRouter();
  const { success, info, error: toastError } = useToast();
  const [checking, setChecking] = useState(false);
  const here = withParams(routes.noAccess, { next });

  if (session.isEntitled) {
    return (
      <AuthCard title="You have access" description="Your account can watch on this server. Enjoy!">
        <Button asChild size="lg" fullWidth>
          <Link href={postAuthDestination(session, next)}>
            <CheckCircle2 aria-hidden="true" />
            Start watching
          </Link>
        </Button>
      </AuthCard>
    );
  }

  const checkAgain = async () => {
    setChecking(true);
    try {
      const me = await store.refreshMe();
      if (me && !(me.entitlements.active || me.entitlements.isStaff)) {
        info('Still waiting', 'The server owner hasn’t given your account access yet.');
      }
    } catch {
      toastError('We couldn’t check', 'The server didn’t answer. Try again in a moment.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <AuthCard
      title="Waiting for access"
      description="Your account is ready, but the server owner still needs to give it access before you can watch."
      footer={
        <Link href={routes.account} className="font-semibold text-fg hover:underline">
          Account settings
        </Link>
      }
    >
      <div className="grid gap-6">
        <NoticeBanner notice={notice === 'welcome' ? notice : null} />
        <div className="grid gap-2 text-sm text-muted">
          <p>
            Ask them to give access to the email address you signed up with
            {session.user?.email ? (
              <>
                : <span className="font-medium [overflow-wrap:anywhere] text-fg">{session.user.email}</span>
              </>
            ) : null}
            .
          </p>
          <p>
            Not sure who runs it? <ContactOwner subject="Access to the server" />.
          </p>
          <Button
            variant="secondary"
            className="mt-2 w-fit"
            loading={checking}
            onClick={() => void checkAgain()}
            leftIcon={<RefreshCw aria-hidden="true" />}
          >
            Check again
          </Button>
        </div>
        <div className="grid gap-3 border-t border-border pt-6">
          <h2 className="font-display text-lg font-bold text-fg">Have an invite link?</h2>
          {session.isRestrictedProfile ? (
            <SwitchToGrownUp next={here} />
          ) : (
            <RedeemInviteForm
              onRedeemed={(access) => {
                success('You’re in!', `Your account now has ${access.plan.name} access.`);
                router.push(postAuthDestination({ ...session, isEntitled: true }, next));
              }}
            />
          )}
        </div>
      </div>
    </AuthCard>
  );
}
