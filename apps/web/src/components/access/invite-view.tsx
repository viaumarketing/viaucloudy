'use client';

import { ApiError } from '@vyntrix/api-client';
import { formatDate, useInvite, useRedeemInvite, useSession, useSessionStore } from '@vyntrix/app-core';
import type { InvitePreview } from '@vyntrix/contracts';
import { CalendarClock, Clock, LinkIcon, Ticket } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { postAuthDestination } from '@/components/guards/rules';
import { Alert, Button, EmptyState, ErrorState, FullPageSpinner, useToast } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { loginHref, routes, withParams } from '@/lib/routes';
import { SwitchToGrownUp } from './access-card';
import { REDEEM_ERRORS } from './redeem-invite-form';

/** "Access lasts 30 days" / "No end date". */
export const accessLengthLabel = (days: number | null): string =>
  days === null ? 'Access has no end date' : `Access lasts ${days} day${days === 1 ? '' : 's'} from when you join`;

/** The invite's own expiry ("Use this link by Dec 31, 2026"), or null when it never expires. */
export const linkExpiryLabel = (expiresAt: string | null): string | null =>
  expiresAt ? `Use this link by ${formatDate(expiresAt)}` : null;

const isInvalidInvite = (error: unknown) =>
  error instanceof ApiError && (error.code === 'invite_invalid' || error.status === 404 || error.code === 'validation_failed');

/**
 * `/invite/<code>`: what the invite gives, then — signed out — create an account with it or sign in first, and —
 * signed in — join with this account. `code` is null when the link's code is not even well formed.
 */
export function InviteView({ code }: { code: string | null }) {
  const session = useSession();
  const invite = useInvite(code);

  if (!code || (invite.isError && isInvalidInvite(invite.error))) return <InvalidInvite />;
  if (session.isLoading || invite.isPending) return <FullPageSpinner />;
  if (invite.isError) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-16">
        <ErrorState
          error={invite.error}
          title="We couldn’t open this invite"
          onRetry={() => void invite.refetch()}
          retrying={invite.isFetching}
        />
      </div>
    );
  }

  const preview = invite.data;
  return (
    <AuthCard
      title={`You’re invited to ${preview.serverName}`}
      description="Someone who runs this media server wants to share their movies and shows with you."
    >
      <div className="grid gap-6">
        <InviteFacts preview={preview} />
        {session.isSignedIn ? <JoinAsSignedIn code={code} preview={preview} /> : <JoinAsGuest code={code} />}
      </div>
    </AuthCard>
  );
}

function InviteFacts({ preview }: { preview: InvitePreview }) {
  const expiry = linkExpiryLabel(preview.expiresAt);
  return (
    <ul className="grid gap-2 rounded-xl bg-white/[0.04] p-4 text-sm text-muted ring-1 ring-border">
      <Fact icon={<Ticket aria-hidden="true" />}>
        Access level: <span className="font-semibold text-fg">{preview.planName}</span>
      </Fact>
      <Fact icon={<Clock aria-hidden="true" />}>{accessLengthLabel(preview.accessDays)}</Fact>
      {expiry && <Fact icon={<CalendarClock aria-hidden="true" />}>{expiry}</Fact>}
      <Fact icon={<LinkIcon aria-hidden="true" />}>It’s free: you never pay anything to watch here.</Fact>
    </ul>
  );
}

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0 text-subtle [&_svg]:size-4">{icon}</span>
      <span>{children}</span>
    </li>
  );
}

function JoinAsGuest({ code }: { code: string }) {
  return (
    <div className="grid gap-3">
      <Button asChild size="lg" fullWidth>
        <Link href={withParams(routes.signup, { invite: code })}>Create your account</Link>
      </Button>
      <Button asChild size="lg" variant="secondary" fullWidth>
        <Link href={loginHref(routes.invite(code))}>I already have an account</Link>
      </Button>
    </div>
  );
}

function JoinAsSignedIn({ code, preview }: { code: string; preview: InvitePreview }) {
  const session = useSession();
  const store = useSessionStore();
  const redeem = useRedeemInvite();
  const router = useRouter();
  const { success } = useToast();
  const [error, setError] = useState<string | null>(null);
  const current = session.me?.subscription ?? null;
  const who = session.user?.email ?? 'your account';

  if (session.isStaff) {
    return (
      <Alert variant="info" title="You run this server">
        Owners and admins already have full access. Send this link to the person you want to invite.
      </Alert>
    );
  }
  if (session.isRestrictedProfile) return <SwitchToGrownUp next={routes.invite(code)} />;

  const join = () => {
    setError(null);
    // `mutateAsync`: the refreshed `me` can re-render this page before `mutate`'s own callbacks would run.
    redeem.mutateAsync(code).then(
      (access) => {
        success('You’re in!', `Your account now has ${access.plan.name} access.`);
        router.push(postAuthDestination({ ...session, isEntitled: true }, null));
      },
      (err: unknown) => setError(describeError(err, REDEEM_ERRORS).message),
    );
  };

  return (
    <div className="grid gap-3">
      {error && <Alert variant="danger">{error}</Alert>}
      {current && session.isEntitled && (
        <p className="text-sm text-muted">
          You already have <span className="font-semibold text-fg">{current.plan.name}</span> access. Joining with
          this link replaces it with <span className="font-semibold text-fg">{preview.planName}</span>.
        </p>
      )}
      <Button size="lg" fullWidth onClick={join} loading={redeem.isPending}>
        Join as {who}
      </Button>
      <p className="text-center text-sm text-muted">
        Not you?{' '}
        {/* Signing out keeps this page: it then offers to create an account or sign in with another one. */}
        <button type="button" onClick={() => void store.signOut()} className="focus-ring rounded font-semibold text-fg hover:underline">
          Sign out
        </button>
      </p>
    </div>
  );
}

function InvalidInvite() {
  return (
    <div className="mx-auto w-full max-w-lg px-4 py-16">
      <EmptyState
        icon={<Ticket aria-hidden="true" />}
        title="This invite link doesn’t work"
        description="It may have expired, been used up or been cancelled by the server owner. Ask them for a new link."
        action={
          <Button asChild variant="secondary">
            <Link href={routes.login}>Sign in</Link>
          </Button>
        }
      />
    </div>
  );
}
