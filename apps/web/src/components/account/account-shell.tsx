'use client';

import { useSession } from '@viaucloudy/app-core';
import { CreditCard, LayoutGrid, MonitorSmartphone, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { postAuthDestination } from '@/components/guards/rules';
import { Button } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';

const NAV = [
  { href: routes.account, label: 'Overview', icon: LayoutGrid },
  { href: routes.accountProfiles, label: 'Profiles', icon: Users },
  { href: routes.accountDevices, label: 'Devices', icon: MonitorSmartphone },
  { href: routes.accountBilling, label: 'Plan & billing', icon: CreditCard },
] as const;

/** Frame of the account pages: heading, who is signed in, and the section navigation. */
export function AccountShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const pathname = usePathname();
  const brandName = useBrandName();
  const user = session.user;
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">Account</h1>
          {user && (
            <p className="mt-1 truncate text-sm text-muted">
              Signed in as <span className="font-medium text-fg">{user.email}</span>
            </p>
          )}
        </div>
        <Button asChild variant="secondary">
          <Link href={postAuthDestination(session)}>Back to {brandName}</Link>
        </Button>
      </div>
      <nav aria-label="Account" className="mt-8">
        <ul className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface/60 p-1 backdrop-blur sm:flex sm:w-fit">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'focus-ring flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors sm:px-4',
                    active ? 'bg-white/10 text-fg' : 'text-muted hover:bg-white/5 hover:text-fg',
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-8">{children}</div>
    </div>
  );
}
