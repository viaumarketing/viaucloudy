'use client';

import { useLegalInfo, useSession } from '@viaucloudy/app-core';
import { ExternalLink, FileText, Settings } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { ContactOperator } from '@/components/billing/plan-notices';
import { Button, EmptyState, ErrorState, Skeleton, SkeletonText } from '@/components/ui';
import { useOperatorName } from '@/lib/brand';
import { routes } from '@/lib/routes';
import { Markdown } from './markdown';

export type LegalKind = 'terms' | 'privacy';

export const LEGAL_TITLES: Record<LegalKind, string> = { terms: 'Terms of use', privacy: 'Privacy policy' };

/** Only absolute http(s) links are followed (the API already guarantees it; checked again before navigating). */
export const externalLegalUrl = (url: string | null | undefined): string | null =>
  url && /^https?:\/\/[^\s/\\]/i.test(url.trim()) ? url.trim() : null;

/** Leaves the site for the operator's published document. Its own function so tests can stub navigation. */
export const legalNavigation = { go: (url: string) => window.location.replace(url) };

/**
 * `/legal/terms` and `/legal/privacy`: the operator's document from `GET /system/legal` — their Markdown text
 * (rendered without HTML), else a redirect to where they publish it, else a friendly "not published yet".
 */
export function LegalDocument({ kind }: { kind: LegalKind }) {
  const legal = useLegalInfo();
  const operator = useOperatorName();
  const title = LEGAL_TITLES[kind];
  const doc = legal.data?.[kind];
  const markdown = doc?.markdown?.trim() ? doc.markdown : null;
  const url = markdown ? null : externalLegalUrl(doc?.url);

  useEffect(() => {
    if (url) legalNavigation.go(url);
  }, [url]);

  return (
    <article className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6 sm:py-16" aria-labelledby="legal-title">
      <header className="mb-10 border-b border-border pb-8">
        <p className="mb-2 text-sm font-semibold tracking-wide text-primary-hover uppercase">Legal</p>
        <h1 id="legal-title" className="font-display text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">
          {title}
        </h1>
        <div className="mt-3 text-base text-muted">
          {legal.isPending ? <Skeleton className="h-5 w-56" /> : <p>Provided by {operator}.</p>}
        </div>
      </header>

      {legal.isPending ? (
        <div className="grid gap-6" aria-busy="true">
          <Skeleton className="h-7 w-48" />
          <SkeletonText lines={4} />
          <Skeleton className="h-7 w-40" />
          <SkeletonText lines={5} />
        </div>
      ) : legal.isError ? (
        <ErrorState
          error={legal.error}
          title={`We couldn’t load the ${title.toLowerCase()}`}
          onRetry={() => void legal.refetch()}
          retrying={legal.isFetching}
        />
      ) : markdown ? (
        <Markdown source={markdown} pageTitle={title} />
      ) : url ? (
        <div role="status" className="grid justify-items-start gap-4">
          <p className="text-base text-muted">
            {operator} publishes its {title.toLowerCase()} on its own website. Taking you there…
          </p>
          <Button asChild variant="secondary">
            <a href={url} rel="noopener noreferrer">
              Open the {title.toLowerCase()}
              <ExternalLink aria-hidden="true" />
            </a>
          </Button>
        </div>
      ) : (
        <NotPublished kind={kind} />
      )}
    </article>
  );
}

function NotPublished({ kind }: { kind: LegalKind }) {
  const { isStaff, isRestrictedProfile } = useSession();
  const operator = useOperatorName();
  const what = LEGAL_TITLES[kind].toLowerCase();
  return (
    <div className="grid gap-6">
      <EmptyState
        icon={<FileText aria-hidden="true" />}
        title={kind === 'terms' ? 'The terms of use aren’t published yet' : 'The privacy policy isn’t published yet'}
        description={
          <>
            {operator} hasn’t added its {what} to this site yet. If you have a question about{' '}
            {kind === 'privacy' ? 'your data' : 'the service'} in the meantime, <ContactOperator subject={LEGAL_TITLES[kind]} />.
          </>
        }
        action={
          isStaff && !isRestrictedProfile ? (
            <Button asChild variant="secondary">
              <Link href={`${routes.adminSettings}#legal`}>
                <Settings aria-hidden="true" />
                Add it in Admin › Settings › Legal
              </Link>
            </Button>
          ) : (
            <Button asChild variant="secondary">
              <Link href={routes.help}>Visit the help centre</Link>
            </Button>
          )
        }
      />
    </div>
  );
}
