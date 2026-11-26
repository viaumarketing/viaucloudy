'use client';

import { RefreshCw, TriangleExclamationPoint } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui';
import { routes } from '@/lib/routes';

/** Route error boundary: something threw while rendering; offer a retry and a way home. */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest?: unknown }).digest ?? '')
      : '';
  return (
    <div
      role="alert"
      className="flex min-h-[70dvh] flex-col items-center justify-center px-4 py-16 text-center"
    >
      <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-danger/10 text-danger ring-1 ring-danger/30">
        <TriangleExclamationPoint className="size-8" aria-hidden="true" />
      </div>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-fg">Something went wrong</h1>
      <p className="mt-3 max-w-md text-muted">
        This page ran into a problem. Trying again usually helps; if it keeps happening, let the server owner
        know.
      </p>
      {digest && <p className="mt-2 font-mono text-xs text-subtle">Reference: {digest}</p>}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Button size="lg" onClick={() => retry()} leftIcon={<RefreshCw aria-hidden="true" />}>
          Try again
        </Button>
        <Button asChild size="lg" variant="secondary">
          <Link href={routes.home}>Home page</Link>
        </Button>
      </div>
    </div>
  );
}
