'use client';

import Link from 'next/link';
import { MetadataAttribution } from '@/components/marketing/attribution';
import { BrandLockup } from '@/components/marketing/brand-lockup';
import { useBrandName, useOperatorName } from '@/lib/brand';
import { routes } from '@/lib/routes';

const COLUMNS = [
  {
    title: 'Discover',
    links: [
      { href: routes.plans, label: 'Plans & pricing' },
      { href: routes.about, label: 'About' },
      { href: routes.help, label: 'Help centre' },
    ],
  },
  {
    title: 'Account',
    links: [
      { href: routes.account, label: 'Your account' },
      { href: routes.accountDevices, label: 'Devices' },
      { href: routes.activate, label: 'Activate a TV' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: routes.terms, label: 'Terms of use' },
      { href: routes.privacy, label: 'Privacy' },
    ],
  },
] as const;

/** Storefront footer: navigation, legal links and the metadata providers' required attribution (with TMDB's logo). */
export function MarketingFooter() {
  const brandName = useBrandName();
  const operator = useOperatorName();
  return (
    <footer className="border-t border-border bg-bg-alt">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1.3fr_2fr] lg:px-8">
        <div className="flex flex-col gap-4">
          <Link href={routes.home} className="focus-ring -m-1 self-start rounded-md p-1">
            <BrandLockup size="sm" decorative />
            <span className="sr-only">{brandName} home</span>
          </Link>
          <p className="max-w-sm text-sm text-muted">
            Movies and series on your TV, computer, phone and tablet — one membership for the whole home.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h2 className="mb-3 text-xs font-semibold tracking-wide text-subtle uppercase">{column.title}</h2>
              <ul className="grid gap-2">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="focus-ring rounded text-sm text-muted transition-colors hover:text-fg"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto grid max-w-7xl gap-4 px-4 py-6 text-xs leading-relaxed text-subtle sm:px-6 lg:px-8">
          <MetadataAttribution />
          <p>
            © {new Date().getFullYear()} {operator}. All rights reserved.
            {operator !== 'ViauCloudy' && ' Powered by ViauCloudy.'}
          </p>
        </div>
      </div>
    </footer>
  );
}
