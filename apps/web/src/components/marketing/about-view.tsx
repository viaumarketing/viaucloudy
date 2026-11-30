'use client';

import { useLegalInfo, useSystemInfo } from '@viaucloudy/app-core';
import { Clapperboard, Info, LifeBuoy, Scale, Server, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui';
import { useBrandName, useOperatorName } from '@/lib/brand';
import { routes } from '@/lib/routes';
import { MetadataAttribution } from './attribution';
import { AbstractBackdrop } from './brand-art';

const CARD = 'rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur-xl sm:p-8';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:gap-6">
      <dt className="w-40 shrink-0 text-sm text-subtle">{label}</dt>
      <dd className="min-w-0 text-sm font-medium break-words text-fg">{children}</dd>
    </div>
  );
}

/** `/about`: what the service is, who runs it, the server's version, and credits (TMDB / TheTVDB). */
export function AboutView() {
  const system = useSystemInfo();
  const legal = useLegalInfo();
  const brandName = useBrandName();
  const operator = useOperatorName();
  const email = legal.data?.contactEmail?.trim() || null;
  const loading = (value: ReactNode, pending: boolean) => (pending ? <Skeleton className="h-4 w-40" /> : value);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <header className="relative isolate overflow-hidden rounded-3xl border border-border">
        <div aria-hidden="true" className="absolute inset-0 -z-10 opacity-70">
          <AbstractBackdrop seed={12} kind="aurora" />
        </div>
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-bg/95 via-bg/75 to-bg/20" aria-hidden="true" />
        <div className="max-w-2xl px-6 py-14 sm:px-10 sm:py-20">
          <p className="mb-3 text-sm font-semibold tracking-wide text-primary-hover uppercase">About</p>
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-balance text-fg sm:text-5xl">
            About {brandName}
          </h1>
          <p className="mt-4 text-lg text-pretty text-muted">
            {brandName} is a subscription streaming service for movies and series. Watch in your browser, on
            phones and tablets, and on smart TVs — with a profile for everyone at home.
          </p>
        </div>
      </header>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="who-title" className={CARD}>
          <h2 id="who-title" className="flex items-center gap-2 font-display text-xl font-bold text-fg">
            <Clapperboard className="size-5 text-primary" aria-hidden="true" />
            Who runs {brandName}
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted">
            {legal.data?.operatorName?.trim() ? (
              <>
                {brandName} is operated by <strong className="font-semibold text-fg">{operator}</strong>, who choose
                the titles in the library and look after memberships and billing.
              </>
            ) : (
              <>The people behind {brandName} choose the titles in the library and look after memberships and billing.</>
            )}
            {email ? (
              <>
                {' '}
                Questions? Write to{' '}
                <a href={`mailto:${email}`} className="font-medium [overflow-wrap:anywhere] text-fg underline underline-offset-2">
                  {email}
                </a>
                .
              </>
            ) : null}
          </p>
          <ul className="mt-5 grid gap-2 text-sm">
            <li>
              <Link href={routes.help} className="focus-ring inline-flex items-center gap-2 rounded-sm font-medium text-fg hover:underline">
                <LifeBuoy className="size-4 text-muted" aria-hidden="true" />
                Help centre
              </Link>
            </li>
            <li>
              <Link href={routes.terms} className="focus-ring inline-flex items-center gap-2 rounded-sm font-medium text-fg hover:underline">
                <Scale className="size-4 text-muted" aria-hidden="true" />
                Terms of use
              </Link>
            </li>
            <li>
              <Link href={routes.privacy} className="focus-ring inline-flex items-center gap-2 rounded-sm font-medium text-fg hover:underline">
                <ShieldCheck className="size-4 text-muted" aria-hidden="true" />
                Privacy policy
              </Link>
            </li>
          </ul>
        </section>

        <section aria-labelledby="server-title" className={CARD}>
          <h2 id="server-title" className="flex items-center gap-2 font-display text-xl font-bold text-fg">
            <Server className="size-5 text-primary" aria-hidden="true" />
            This service
          </h2>
          {system.isError ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted">
              <Info className="size-4" aria-hidden="true" />
              The server didn’t answer just now, so its details can’t be shown.
            </p>
          ) : (
            <dl className="mt-4 divide-y divide-border">
              <Detail label="Name">{loading(system.data?.name, system.isPending)}</Detail>
              <Detail label="Server version">{loading(system.data && `ViauCloudy ${system.data.version}`, system.isPending)}</Detail>
              {process.env.NEXT_PUBLIC_APP_VERSION && (
                <Detail label="Web app version">{process.env.NEXT_PUBLIC_APP_VERSION}</Detail>
              )}
              <Detail label="TV sign-in">
                {loading(
                  system.data?.activationUrl ? (
                    <Link href={routes.activate} className="underline underline-offset-2">
                      {system.data.activationUrl.replace(/^https?:\/\//, '')}
                    </Link>
                  ) : (
                    '—'
                  ),
                  system.isPending,
                )}
              </Detail>
            </dl>
          )}
          <p className="mt-5 text-xs text-subtle">
            Powered by ViauCloudy, streaming software for running your own subscription service.
          </p>
        </section>
      </div>

      <section aria-labelledby="credits-title" className={`${CARD} mt-6`}>
        <h2 id="credits-title" className="font-display text-xl font-bold text-fg">
          Credits &amp; attribution
        </h2>
        <p className="mt-2 text-sm text-muted">
          Titles, descriptions, cast and artwork come from community-built film and TV databases.
        </p>
        <MetadataAttribution size="md" className="mt-5 text-sm leading-6 text-muted" />
      </section>
    </div>
  );
}
