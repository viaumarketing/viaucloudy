import { Compass } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandLockup } from '@/components/marketing/brand-lockup';
import { Button } from '@/components/ui';
import { getServerBrandName } from '@/lib/brand-server';
import { routes } from '@/lib/routes';

export const metadata: Metadata = { title: 'Page not found' };

export default async function NotFound() {
  const brandName = await getServerBrandName();
  return (
    <div className="bg-night-sky flex min-h-dvh flex-col">
      <header className="flex h-16 items-center px-4 sm:px-8">
        <Link href={routes.home} className="focus-ring -m-1 rounded-md p-1" aria-label={`${brandName} home`}>
          <BrandLockup size="sm" decorative />
        </Link>
      </header>
      <main id="main" className="flex flex-1 flex-col items-center justify-center px-4 pb-24 text-center">
        <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-white/5 text-muted ring-1 ring-border">
          <Compass className="size-8" aria-hidden="true" />
        </div>
        <p className="font-display text-sm font-bold tracking-widest text-primary uppercase">Error 404</p>
        <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-fg sm:text-5xl">
          Lost in the clouds
        </h1>
        <p className="mt-4 max-w-md text-muted">
          The page you are looking for does not exist or has moved. Let’s get you back to something good.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg">
            <Link href={routes.profiles}>Go to {brandName}</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href={routes.home}>Home page</Link>
          </Button>
        </div>
      </main>
    </div>
  );
}
