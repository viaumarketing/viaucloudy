'use client';

import { useSession } from '@viaucloudy/app-core';
import { ChevronDown, Flame, House, ListVideo, LogOut, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { ProfileMenu } from './profile-menu';
import { useScrolled } from './use-scrolled';

interface NavLink {
  href: string;
  label: string;
}

const MAIN_NAV: NavLink[] = [
  { href: routes.browse, label: 'Home' },
  { href: routes.shows, label: 'Shows' },
  { href: routes.movies, label: 'Movies' },
  { href: routes.newAndPopular, label: 'New & Popular' },
  { href: routes.myList, label: 'My List' },
];

const KIDS_NAV: NavLink[] = [
  { href: routes.kids, label: 'Home' },
  { href: routes.myList, label: 'My List' },
];

const isActive = (pathname: string, href: string) =>
  href === routes.browse || href === routes.kids
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);

/**
 * Streaming app header: transparent over the hero, solid once scrolled. Kids profiles get a simplified nav with
 * an "Exit Kids" shortcut back to the profile picker, drawn in dark ink over the bright Kids home.
 */
export function WatchHeader() {
  const { isKidsProfile } = useSession();
  const pathname = usePathname();
  const scrolled = useScrolled();
  const brandName = useBrandName();
  const nav = isKidsProfile ? KIDS_NAV : MAIN_NAV;
  const current = nav.find((link) => isActive(pathname, link.href));
  // The Kids home is a bright page: dark ink and a light bar instead of the night-sky header.
  const light = isKidsProfile && pathname === routes.kids;

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-[background-color,box-shadow] duration-300 ease-brand',
        light
          ? scrolled
            ? 'bg-white/88 shadow-[0_1px_0_rgb(16_24_58/0.08)] backdrop-blur-xl'
            : 'bg-transparent'
          : scrolled
            ? 'bg-bg/92 shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl'
            : 'bg-gradient-to-b from-black/75 via-black/35 to-transparent',
      )}
    >
      <div className="flex h-16 items-center gap-4 px-4 sm:px-6 lg:h-[4.5rem] lg:gap-8 lg:px-12 3xl:px-16">
        <Link
          href={isKidsProfile ? routes.kids : routes.browse}
          className="focus-ring -m-1 flex items-center gap-2 rounded-md p-1"
          aria-label={`${brandName} home`}
        >
          <Logo className="hidden h-7 sm:block" tone={light ? 'light' : 'dark'} decorative />
          <Logo variant="mark" className="h-8 sm:hidden" decorative />
          {isKidsProfile && <Badge variant="highlight">Kids</Badge>}
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-5 lg:flex">
          {nav.map((link) => {
            const active = isActive(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'focus-ring rounded text-sm font-medium transition-colors',
                  light
                    ? active
                      ? 'font-bold text-[#10183a]'
                      : 'text-[#2a3566] hover:text-[#10183a]'
                    : active
                      ? 'font-semibold text-fg'
                      : 'text-muted hover:text-fg',
                )}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Compact navigation below the lg breakpoint. */}
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              'focus-ring flex items-center gap-1 rounded-md px-1 py-1 text-sm font-semibold lg:hidden',
              light ? 'text-[#10183a]' : 'text-fg',
            )}
          >
            {current?.label ?? 'Browse'}
            <ChevronDown className="size-4" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {nav.map((link) => (
              <DropdownMenuItem
                key={link.href}
                asChild
                className={cn(isActive(pathname, link.href) && 'font-semibold')}
              >
                <Link href={link.href} aria-current={isActive(pathname, link.href) ? 'page' : undefined}>
                  {link.label}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
          <IconButton
            asChild
            label="Search"
            icon={null}
            className={cn(light && 'text-[#10183a] hover:bg-[#10183a]/8')}
          >
            <Link href={routes.search} aria-current={pathname === routes.search ? 'page' : undefined}>
              <Search aria-hidden="true" />
            </Link>
          </IconButton>
          {isKidsProfile && (
            <Button
              asChild
              variant="secondary"
              size="sm"
              className={cn(light && 'bg-[#10183a]/8 text-[#10183a] hover:bg-[#10183a]/14')}
            >
              <Link href={routes.profiles}>
                <LogOut aria-hidden="true" />
                {/* Icon only on phones (the label stays for screen readers): the row must fit 360 px. */}
                <span className="sr-only sm:not-sr-only">Exit Kids</span>
              </Link>
            </Button>
          )}
          <ProfileMenu />
        </div>
      </div>
    </header>
  );
}

interface TabLink {
  href: string;
  label: string;
  icon: ReactNode;
  /** Also active on these paths. */
  match?: string[];
}

/**
 * Bottom tab bar on phones and tablets (below the lg breakpoint, where the header collapses its links into a
 * menu): Home, New & Popular, Search and My List within thumb reach.
 */
export function WatchBottomNav() {
  const { isKidsProfile } = useSession();
  const pathname = usePathname();
  const light = isKidsProfile && pathname === routes.kids;
  const tabs: TabLink[] = isKidsProfile
    ? [
        { href: routes.kids, label: 'Home', icon: <House aria-hidden="true" /> },
        { href: routes.search, label: 'Search', icon: <Search aria-hidden="true" /> },
        { href: routes.myList, label: 'My List', icon: <ListVideo aria-hidden="true" /> },
      ]
    : [
        {
          href: routes.browse,
          label: 'Home',
          icon: <House aria-hidden="true" />,
          match: [routes.shows, routes.movies],
        },
        { href: routes.newAndPopular, label: 'New & Popular', icon: <Flame aria-hidden="true" /> },
        { href: routes.search, label: 'Search', icon: <Search aria-hidden="true" /> },
        { href: routes.myList, label: 'My List', icon: <ListVideo aria-hidden="true" /> },
      ];
  return (
    <nav
      aria-label="Quick navigation"
      className={cn(
        'fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden',
        light ? 'border-[#10183a]/10 bg-white/90' : 'border-white/8 bg-bg/92',
      )}
    >
      <ul className="mx-auto flex h-16 max-w-xl items-stretch justify-around">
        {tabs.map((tab) => {
          const active = pathname === tab.href || (tab.match ?? []).some((m) => pathname.startsWith(m));
          return (
            <li key={tab.href} className="flex flex-1">
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'focus-ring flex flex-1 flex-col items-center justify-center gap-1 rounded-md text-[0.6875rem] font-semibold transition-colors [&_svg]:size-6',
                  light
                    ? active
                      ? 'text-[#10183a]'
                      : 'text-[#3b4775] hover:text-[#10183a]'
                    : active
                      ? 'text-fg'
                      : 'text-muted hover:text-fg',
                )}
              >
                {tab.icon}
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
