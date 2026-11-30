'use client';

import { useSession } from '@viaucloudy/app-core';
import {
  ChevronDown,
  CircleQuestionMark,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MonitorSmartphone,
  Settings,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import {
  Avatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui';
import { routes } from '@/lib/routes';
import { useSignOutAction } from './use-sign-out';

/** Storefront account menu (signed in): account pages, admin for staff, sign out. */
export function AccountMenu() {
  const { user, profile, isStaff, isRestrictedProfile } = useSession();
  const signOut = useSignOutAction();
  if (!user) return null;
  const name = profile?.name ?? user.displayName ?? user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="focus-ring group flex items-center gap-1.5 rounded-md p-0.5"
        aria-label={`Account menu for ${user.displayName ?? user.email}`}
      >
        <Avatar src={profile?.avatarUrl} name={name} size="sm" decorative />
        <ChevronDown
          className="size-4 text-muted transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel className="normal-case tracking-normal">
          <span className="block truncate text-sm font-semibold text-fg">
            {user.displayName ?? 'Your account'}
          </span>
          <span className="block truncate text-xs font-normal text-muted">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild icon={<Settings />}>
          <Link href={routes.account}>Account</Link>
        </DropdownMenuItem>
        {!isRestrictedProfile && (
          <DropdownMenuItem asChild icon={<Users />}>
            <Link href={routes.manageProfiles}>Profiles</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild icon={<MonitorSmartphone />}>
          <Link href={routes.accountDevices}>Devices</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild icon={<CreditCard />}>
          <Link href={routes.accountBilling}>Billing</Link>
        </DropdownMenuItem>
        {isStaff && !isRestrictedProfile && (
          <DropdownMenuItem asChild icon={<LayoutDashboard />}>
            <Link href={routes.admin}>Admin dashboard</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild icon={<CircleQuestionMark />}>
          <Link href={routes.help}>Help</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<LogOut />} onSelect={signOut}>
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
