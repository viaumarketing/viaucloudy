'use client';

import { useProfiles, useSelectProfile, useSession } from '@viaucloudy/app-core';
import {
  ChevronDown,
  CircleQuestionMark,
  LayoutDashboard,
  LogOut,
  Pencil,
  Settings,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { watchHome } from '@/components/guards/rules';
import {
  Avatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useToast,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { describeError } from '@/lib/errors';
import { routes, withParams } from '@/lib/routes';
import { useSignOutAction } from './use-sign-out';

const QUICK_SWITCH_LIMIT = 4;

/** Watch-app profile menu: quick profile switch, manage profiles, account, admin (staff), help, sign out. */
export function ProfileMenu() {
  const { profile, user, isStaff, isKidsProfile, isRestrictedProfile } = useSession();
  const brandName = useBrandName();
  const profiles = useProfiles();
  const select = useSelectProfile();
  const router = useRouter();
  const { error } = useToast();
  const signOut = useSignOutAction();
  if (!profile || !user) return null;

  const others = (profiles.data ?? []).filter((p) => p.id !== profile.id).slice(0, QUICK_SWITCH_LIMIT);

  const switchTo = (id: string, locked: boolean) => {
    // A locked profile needs its PIN: the profile page asks for it (no request that is sure to be refused).
    if (locked) return router.push(withParams(routes.profiles, { select: id }));
    select.mutate(
      { profileId: id },
      {
        onSuccess: (result) => {
          if (result.ok) router.push(watchHome(result.me.profile?.isKids ?? false));
          // Locked profile (or throttled): the profile page asks for the PIN. Not for `superseded` (a sign-out or
          // another selection came meanwhile and decides what is shown): that page would pick this profile again.
          else if (result.reason === 'pin_required' || result.reason === 'rate_limited')
            router.push(withParams(routes.profiles, { select: id }));
        },
        onError: (err) => error('Could not switch profile', describeError(err).message),
      },
    );
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="focus-ring group flex items-center gap-1.5 rounded-md p-0.5"
        aria-label={`Profile menu, ${profile.name}`}
      >
        <Avatar src={profile.avatarUrl} name={profile.name} size="sm" decorative />
        <ChevronDown
          className="hidden size-4 text-muted transition-transform group-data-[state=open]:rotate-180 sm:block"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel className="flex items-center gap-2.5 normal-case tracking-normal">
          <Avatar src={profile.avatarUrl} name={profile.name} size="sm" decorative />
          <span className="grid">
            <span className="truncate text-sm font-semibold text-fg">{profile.name}</span>
            <span className="truncate text-xs font-normal text-muted">
              {isKidsProfile ? 'Kids profile' : user.email}
            </span>
          </span>
        </DropdownMenuLabel>
        {others.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Switch profile</DropdownMenuLabel>
            {others.map((p) => (
              <DropdownMenuItem
                key={p.id}
                disabled={select.isPending}
                onSelect={() => switchTo(p.id, p.hasPin)}
                icon={
                  <Avatar
                    src={p.avatarUrl}
                    name={p.name}
                    size="xs"
                    decorative
                    className="[&_svg]:text-current"
                  />
                }
              >
                {p.name}
                {p.hasPin && <span className="sr-only"> (locked)</span>}
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild icon={<Users />}>
          <Link href={routes.profiles}>All profiles</Link>
        </DropdownMenuItem>
        {/* Restricted (kids, below 18+) profiles cannot manage profiles; kids profiles stay out of the account area. */}
        {!isRestrictedProfile && (
          <DropdownMenuItem asChild icon={<Pencil />}>
            <Link href={routes.manageProfiles}>Manage profiles</Link>
          </DropdownMenuItem>
        )}
        {!isKidsProfile && (
          <DropdownMenuItem asChild icon={<Settings />}>
            <Link href={routes.account}>Account</Link>
          </DropdownMenuItem>
        )}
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
          Sign out of {brandName}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
