'use client';

import { formatDate, formatQuality, useSession } from '@vyntrix/app-core';
import type { SubscriptionSummary } from '@vyntrix/contracts';
import { Library, MonitorPlay, Sparkles, Ticket, UserRound, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Alert, Button, useToast } from '@/components/ui';
import { routes, withParams } from '@/lib/routes';
import { ContactOwner, useOwnerContact } from './owner-contact';
import { RedeemInviteForm } from './redeem-invite-form';

const CARD = 'rounded-2xl border border-border bg-surface/80 p-6 shadow-card backdrop-blur-xl sm:p-7';

/** One line about how long the access lasts. */
export function accessEndSummary(access: Pick<SubscriptionSummary, 'currentPeriodEnd' | 'provider'>): string {
  const end = access.currentPeriodEnd ? formatDate(access.currentPeriodEnd) : null;
  // Bought in an earlier version of the server, when servers could sell plans: it runs out and is not renewed.
  if (access.provider === 'stripe') {
    return end ? `Bought earlier. It ends on ${end} and isn’t renewed.` : 'Bought earlier, and isn’t renewed.';
  }
  return end ? `Your access ends on ${end}.` : 'Your access has no end date.';
}

/** `/account`: what this account can do on the server, or how to get access. */
export function AccessCard({ id = 'access' }: { id?: string }) {
  const session = useSession();
  const titleId = `${id}-title`;
  const me = session.me;
  const access = me?.subscription ?? null;

  let body: ReactNode;
  if (session.isStaff) body = <StaffAccess restricted={session.isRestrictedProfile} />;
  else if (me?.entitlements.active && access) body = <LiveAccess access={access} />;
  else body = <NoAccess restricted={session.isRestrictedProfile} />;

  return (
    <section id={id} aria-labelledby={titleId} className={`${CARD} scroll-mt-24`}>
      <h2 id={titleId} className="text-xs font-semibold tracking-wide text-subtle uppercase">
        Your access
      </h2>
      <div className="mt-4">{body}</div>
    </section>
  );
}

function StaffAccess({ restricted }: { restricted: boolean }) {
  return (
    <div className="grid gap-4">
      <p className="font-display text-2xl font-extrabold text-fg">You run this server</p>
      <p className="max-w-xl text-sm text-muted">
        Owners and admins can watch everything. To let family and friends watch, send them an invite link.
      </p>
      {!restricted && (
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={routes.adminInvites}>
              <Ticket aria-hidden="true" />
              Invite people
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href={routes.adminPlans}>Access levels</Link>
          </Button>
        </div>
      )}
    </div>
  );
}

function LiveAccess({ access }: { access: SubscriptionSummary }) {
  const { plan } = access;
  const { displayName } = useOwnerContact();
  const libraries = plan.libraryNames;
  return (
    <div className="grid gap-6">
      <div className="min-w-0">
        <p className="font-display text-3xl font-extrabold tracking-tight text-fg">{plan.name}</p>
        <p className="mt-2 max-w-xl text-sm text-muted">{accessEndSummary(access)}</p>
      </div>

      {/* One row per fact on phones (three facts would leave a 2-column grid with an empty cell), three tiles above. */}
      <dl className="grid gap-2 sm:grid-cols-3 sm:gap-3">
        <Fact icon={<MonitorPlay aria-hidden="true" />} label="Screens at a time" value={String(plan.maxStreams)} />
        <Fact icon={<Sparkles aria-hidden="true" />} label="Best quality" value={formatQuality(plan.maxQuality)} />
        <Fact icon={<Users aria-hidden="true" />} label="Profiles" value={String(plan.maxProfiles)} />
      </dl>
      {libraries && (
        <p className="flex items-start gap-2 text-sm text-muted">
          <Library className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Libraries you can watch: <span className="text-fg">{libraries.length ? libraries.join(', ') : 'none yet'}</span>
          </span>
        </p>
      )}
      <p className="text-sm text-muted">
        {displayName.charAt(0).toUpperCase() + displayName.slice(1)} decides what your account can do. To change
        it, <ContactOwner subject="My access" />.
      </p>
    </div>
  );
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-border sm:flex-col sm:items-start sm:justify-start sm:gap-1 sm:p-3">
      <dt className="flex items-center gap-1.5 text-xs text-subtle [&_svg]:size-3.5">
        {icon}
        {label}
      </dt>
      <dd className="font-display text-base font-bold text-fg sm:text-lg">{value}</dd>
    </div>
  );
}

/** Restricted profiles (kids, or below 18+) cannot use invite links (the API answers 403). */
export function SwitchToGrownUp({ next }: { next: string }) {
  return (
    <Alert
      variant="info"
      title="Invite links need a grown-up"
      action={
        <Button asChild size="sm" variant="secondary">
          <Link href={withParams(routes.profiles, { next })}>
            <UserRound aria-hidden="true" />
            Switch profile
          </Link>
        </Button>
      }
    >
      Using an invite link is done from a grown-up’s profile.
    </Alert>
  );
}

function NoAccess({ restricted }: { restricted: boolean }) {
  const { success } = useToast();
  return (
    <div className="grid gap-4">
      <p className="font-display text-2xl font-extrabold text-fg">No access yet</p>
      <p className="max-w-xl text-sm text-muted">
        Your account is ready, but it can’t watch anything on this server yet. Ask the server owner to give you
        access, or use an invite link they sent you. Your profiles, lists and history stay here either way.
      </p>
      <p className="text-sm text-muted">
        Need help? <ContactOwner subject="Access to the server" />.
      </p>
      {restricted ? (
        <SwitchToGrownUp next={routes.account} />
      ) : (
        <RedeemInviteForm onRedeemed={(access) => success('You’re in!', `Your account now has ${access.plan.name} access.`)} />
      )}
    </div>
  );
}
