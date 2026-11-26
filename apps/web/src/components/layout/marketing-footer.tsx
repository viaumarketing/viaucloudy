import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { routes } from '@/lib/routes';

const COLUMNS = [
  {
    title: 'ViauCloudy',
    links: [
      { href: routes.plans, label: 'Plans & pricing' },
      { href: routes.about, label: 'About' },
      { href: routes.help, label: 'Help centre' },
    ],
  },
  {
    title: 'Account',
    links: [
      { href: routes.login, label: 'Sign in' },
      { href: routes.account, label: 'Your account' },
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

const external =
  'font-medium text-muted underline decoration-white/20 underline-offset-2 hover:text-fg hover:decoration-white/60';

/** Storefront footer: navigation, legal links and the metadata providers' required attribution. */
export function MarketingFooter() {
  return (
    <footer className="border-t border-border bg-bg-alt">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1.3fr_2fr] lg:px-8">
        <div className="flex flex-col gap-4">
          <Logo className="h-7 self-start" />
          <p className="max-w-sm text-sm text-muted">
            Movies and shows, streamed from your own cloud — on the web, phones, tablets and TVs.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h2 className="mb-3 text-xs font-semibold tracking-wide text-subtle uppercase">
                {column.title}
              </h2>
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
        <div className="mx-auto grid max-w-7xl gap-3 px-4 py-6 text-xs leading-relaxed text-subtle sm:px-6 lg:px-8">
          <p>
            Movie and TV metadata and artwork are provided by{' '}
            <a
              href="https://www.themoviedb.org/"
              target="_blank"
              rel="noopener noreferrer"
              className={external}
            >
              TMDB
            </a>{' '}
            and{' '}
            <a href="https://thetvdb.com/" target="_blank" rel="noopener noreferrer" className={external}>
              TheTVDB
            </a>
            . This product uses the TMDB API but is not endorsed or certified by TMDB. TV information and
            images are provided by TheTVDB.com, but we are not endorsed or certified by TheTVDB.com or its
            affiliates.
          </p>
          <p>
            © {new Date().getFullYear()} ViauCloudy. Streaming software you run yourself; the server owner is
            responsible for the content it serves.
          </p>
        </div>
      </div>
    </footer>
  );
}
