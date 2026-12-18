'use client';

import { useSystemInfo } from '@vyntrix/app-core';
import {
  ArrowLeft,
  Clapperboard,
  LayoutDashboard,
  Layers,
  Library,
  ListChecks,
  Menu,
  MonitorPlay,
  ScrollText,
  Settings,
  ShieldCheck,
  Ticket,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import { Badge, Button, IconButton, Sheet, SheetContent, SheetTrigger, Skeleton } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { AccountMenu } from './account-menu';

interface AdminNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export const ADMIN_NAV: AdminNavItem[] = [
  { href: routes.admin, label: 'Dashboard', icon: LayoutDashboard },
  { href: routes.adminLibraries, label: 'Libraries', icon: Library },
  { href: routes.adminTitles, label: 'Titles', icon: Clapperboard },
  { href: routes.adminCollections, label: 'Collections', icon: Layers },
  { href: routes.adminUsers, label: 'Users', icon: Users },
  { href: routes.adminInvites, label: 'Invites', icon: Ticket },
  { href: routes.adminPlans, label: 'Access levels', icon: ShieldCheck },
  { href: routes.adminSessions, label: 'Now playing', icon: MonitorPlay },
  { href: routes.adminJobs, label: 'Jobs', icon: ListChecks },
  { href: routes.adminSettings, label: 'Settings', icon: Settings },
  { href: routes.adminAudit, label: 'Audit log', icon: ScrollText },
];

const isActive = (pathname: string, href: string) =>
  href === routes.admin ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

function AdminNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="flex flex-col gap-0.5">
      {ADMIN_NAV.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'focus-ring flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              active ? 'bg-primary/12 text-fg' : 'text-muted hover:bg-white/5 hover:text-fg',
            )}
          >
            <Icon
              className={cn('size-4.5 shrink-0', active ? 'text-primary' : 'text-subtle')}
              aria-hidden="true"
            />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Admin dashboard chrome: sidebar navigation (sheet on small screens) and a topbar with the server name. */
export function AdminShell({ children }: { children: ReactNode }) {
  const system = useSystemInfo();
  const brandName = useBrandName();
  const [navOpen, setNavOpen] = useState(false);

  return (
    <div className="min-h-dvh bg-bg lg:grid lg:grid-cols-[15.5rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-border bg-bg-alt px-3 py-5 lg:flex">
        <Link
          href={routes.admin}
          className="focus-ring mx-2 flex items-center gap-2 rounded-md"
          aria-label="Admin dashboard"
        >
          <Logo className="h-7" decorative />
        </Link>
        <AdminNav />
        <div className="mt-auto px-2">
          <Button asChild variant="ghost" size="sm" fullWidth className="justify-start">
            <Link href={routes.browse}>
              <ArrowLeft aria-hidden="true" />
              Back to {brandName}
            </Link>
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-bg/85 px-4 backdrop-blur-xl sm:px-6">
          <Sheet open={navOpen} onOpenChange={setNavOpen}>
            <SheetTrigger asChild>
              <IconButton
                label="Open admin navigation"
                icon={<Menu aria-hidden="true" />}
                tooltip={false}
                className="lg:hidden"
              />
            </SheetTrigger>
            <SheetContent side="left" title="Admin" className="bg-bg-alt">
              <AdminNav onNavigate={() => setNavOpen(false)} />
            </SheetContent>
          </Sheet>
          <div className="flex min-w-0 items-center gap-2.5">
            {system.data ? (
              <span className="truncate font-display text-base font-bold text-fg">{system.data.name}</span>
            ) : (
              <Skeleton className="h-5 w-32" />
            )}
            <Badge variant="info" size="sm">
              Admin
            </Badge>
          </div>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Button asChild variant="secondary" size="sm">
              <Link href={routes.browse}>
                <ArrowLeft aria-hidden="true" />
                {/* Icon only on phones (the label stays for screen readers). */}
                <span className="sr-only sm:not-sr-only">Back to app</span>
              </Link>
            </Button>
            <AccountMenu />
          </div>
        </header>
        <main id="main" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
