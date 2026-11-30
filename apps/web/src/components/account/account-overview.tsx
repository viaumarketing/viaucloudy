'use client';

import { ArrowRight, MonitorSmartphone, Tv, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { InvoicesList } from '@/components/billing/invoices-list';
import { MembershipCard } from '@/components/billing/membership-card';
import { routes } from '@/lib/routes';
import { AccountDetails, AccountSecurity } from './account-details';

/** `/account`: membership first, then recent invoices, account details, security and shortcuts. */
export function AccountOverview() {
  return (
    <div className="grid gap-6">
      <MembershipCard />
      <InvoicesList limit={5} title="Recent payments" hideWhenEmpty showAllLink />
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] lg:items-start">
        <AccountDetails />
        <div className="grid content-start gap-6">
          <AccountSecurity />
          <nav aria-label="More account settings" className="grid gap-2">
            <Shortcut href={routes.accountProfiles} icon={<Users aria-hidden="true" />} title="Profiles & parental controls" />
            <Shortcut href={routes.accountDevices} icon={<MonitorSmartphone aria-hidden="true" />} title="Signed-in devices" />
            <Shortcut href={routes.activate} icon={<Tv aria-hidden="true" />} title="Sign in on a TV" />
          </nav>
        </div>
      </div>
    </div>
  );
}

function Shortcut({ href, icon, title }: { href: string; icon: ReactNode; title: string }) {
  return (
    <Link
      href={href}
      className="focus-ring group flex items-center gap-3 rounded-xl border border-border bg-surface/70 px-4 py-3 text-sm font-semibold text-fg transition-colors hover:border-border-strong hover:bg-surface"
    >
      <span className="text-muted [&_svg]:size-4">{icon}</span>
      <span className="flex-1">{title}</span>
      <ArrowRight className="size-4 text-subtle transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  );
}
