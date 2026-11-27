'use client';

import { useSession } from '@viaucloudy/app-core';
import { ChevronDown, LogOut, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
 * an "Exit Kids" shortcut back to the profile picker.
 */
export function WatchHeader() {
  const { isKidsProfile } = useSession();
  const pathname = usePathname();
  const scrolled = useScrolled();
  const nav = isKidsProfile ? KIDS_NAV : MAIN_NAV;
  const current = nav.find((link) => isActive(pathname, link.href));

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-[background-color,box-shadow] duration-300 ease-brand',
        scrolled
          ? 'bg-bg/92 shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl'
          : 'bg-gradient-to-b from-black/75 via-black/35 to-transparent',
      )}
    >
      <div className="flex h-16 items-center gap-4 px-4 sm:px-6 lg:h-[4.5rem] lg:gap-8 lg:px-12">
        <Link
          href={isKidsProfile ? routes.kids : routes.browse}
          className="focus-ring -m-1 flex items-center gap-2 rounded-md p-1"
          aria-label="ViauCloudy home"
        >
          <Logo className="hidden h-7 sm:block" decorative />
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
                  active ? 'font-semibold text-fg' : 'text-muted hover:text-fg',
                )}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Compact navigation below the lg breakpoint. */}
        <DropdownMenu>
          <DropdownMenuTrigger className="focus-ring flex items-center gap-1 rounded-md px-1 py-1 text-sm font-semibold text-fg lg:hidden">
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
          <IconButton asChild label="Search" icon={null}>
            <Link href={routes.search}>
              <Search aria-hidden="true" />
            </Link>
          </IconButton>
          {isKidsProfile && (
            <Button asChild variant="secondary" size="sm">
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
