'use client';

import { useSession, useSystemInfo } from '@vyntrix/app-core';
import { Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Logo } from '@/components/brand/logo';
import { postAuthDestination } from '@/components/guards/rules';
import { BrandLockup } from '@/components/marketing/brand-lockup';
import { Button, IconButton, Sheet, SheetContent, SheetTrigger, Skeleton } from '@/components/ui';
import { useBrandName } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { AccountMenu } from './account-menu';

const LINKS = [
  { href: routes.about, label: 'About' },
  { href: routes.help, label: 'Help' },
] as const;

/**
 * Public header: logo, About, Help, and sign-in (plus "Get started" while anyone may sign up) — or
 * "Open <brand>" + account menu.
 */
export function MarketingHeader() {
  const session = useSession();
  const system = useSystemInfo();
  const signupOpen = !!system.data && (system.data.registrationOpen || system.data.setupRequired);
  const brandName = useBrandName();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  // No access → "waiting for access"; no profile yet → "Who's watching?"; else the profile's home.
  const openHref = postAuthDestination(session);

  return (
    <header className="sticky top-0 z-40 border-b border-white/5 bg-bg/75 backdrop-blur-xl supports-[backdrop-filter]:bg-bg/60">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:px-8">
        <Link
          href={routes.home}
          className="focus-ring -m-1 shrink-0 rounded-md p-1"
          aria-label={`${brandName} home`}
        >
          <BrandLockup className="hidden sm:inline-flex" decorative />
          <Logo variant="mark" className="h-9 sm:hidden" decorative />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname === link.href ? 'page' : undefined}
              className={cn(
                'focus-ring rounded-md px-3 py-2 text-sm font-medium text-muted transition-colors hover:text-fg',
                pathname === link.href && 'text-fg',
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
          {session.isLoading ? (
            <Skeleton className="h-9 w-40 rounded-md" />
          ) : session.isSignedIn ? (
            <>
              <Button asChild size="sm" className="hidden sm:inline-flex">
                <Link href={openHref}>Open {brandName}</Link>
              </Button>
              <AccountMenu />
            </>
          ) : (
            <>
              <Button asChild variant={signupOpen ? 'ghost' : 'primary'} size="sm">
                <Link href={routes.login}>Sign in</Link>
              </Button>
              {signupOpen && (
                <Button asChild size="sm">
                  <Link href={routes.signup}>Get started</Link>
                </Button>
              )}
            </>
          )}
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <IconButton
                label="Open menu"
                icon={<Menu aria-hidden="true" />}
                tooltip={false}
                className="md:hidden"
              />
            </SheetTrigger>
            <SheetContent title="Menu" side="right">
              <nav aria-label="Mobile" className="flex flex-col gap-1 pt-2">
                {session.isSignedIn && (
                  <Link
                    href={openHref}
                    onClick={() => setMenuOpen(false)}
                    className="focus-ring rounded-md px-3 py-3 text-base font-semibold text-fg hover:bg-white/5"
                  >
                    Open {brandName}
                  </Link>
                )}
                {[...LINKS, { href: routes.activate, label: 'Activate a TV' }].map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMenuOpen(false)}
                    className="focus-ring rounded-md px-3 py-3 text-base font-medium text-muted hover:bg-white/5 hover:text-fg"
                  >
                    {link.label}
                  </Link>
                ))}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
