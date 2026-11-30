'use client';

import { useApplyMatch, useMatchCandidates } from '@viaucloudy/app-core';
import type { AdminTitleDetail, MatchCandidate, MatchCandidatesQuery, MetadataProvider } from '@viaucloudy/contracts';
import { ImageOff, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Select,
  Skeleton,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { adminSettingsHref } from '../links';

const MATCH_ERRORS = {
  metadata_not_configured: 'No metadata key is set up for this provider yet.',
  metadata_provider_error: 'The provider did not answer. Try again in a moment.',
  not_found: 'The provider does not know this id any more. Search again.',
  validation_failed: 'TheTVDB has no movies. Use TMDB for movies.',
};

const providerName = (p: MetadataProvider) => (p === 'tmdb' ? 'TMDB' : 'TheTVDB');

/** "Fix match": search TMDB / TheTVDB for the right movie or show and pin the title to it. */
export function FixMatchDialog({
  title,
  open,
  onOpenChange,
}: {
  title: AdminTitleDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [q, setQ] = useState(title.title);
  const [year, setYear] = useState(title.year ? String(title.year) : '');
  const [provider, setProvider] = useState<MetadataProvider | 'default'>('default');
  const [query, setQuery] = useState<MatchCandidatesQuery>({});
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const apply = useApplyMatch();
  const { success } = useToast();
  const [applyError, setApplyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQ(title.title);
    setYear(title.year ? String(title.year) : '');
    setProvider('default');
    setQuery({});
    setApplyError(null);
  }, [open, title.title, title.year]);

  const candidates = useMatchCandidates(title.id, query, { enabled: open });
  const notConfigured = candidates.error && describeError(candidates.error).code === 'metadata_not_configured';

  const search = (event: FormEvent) => {
    event.preventDefault();
    const next: MatchCandidatesQuery = {};
    if (q.trim()) next.q = q.trim();
    if (/^\d{4}$/.test(year.trim())) next.year = Number(year);
    if (provider !== 'default') next.provider = provider;
    setQuery(next);
  };

  const choose = (candidate: MatchCandidate) => {
    const key = `${candidate.provider}-${candidate.providerId}`;
    setApplyingId(key);
    setApplyError(null);
    apply.mutate(
      { titleId: title.id, input: { provider: candidate.provider, providerId: candidate.providerId } },
      {
        onSuccess: () => {
          success('Match fixed', `${title.title} now uses ${candidate.title}${candidate.year ? ` (${candidate.year})` : ''} from ${providerName(candidate.provider)}.`);
          onOpenChange(false);
        },
        onError: (error) => setApplyError(describeError(error, MATCH_ERRORS).message),
        onSettled: () => setApplyingId(null),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !apply.isPending && onOpenChange(next)}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Fix match</DialogTitle>
          <DialogDescription>
            Search for the right {title.type === 'show' ? 'show' : 'movie'} and choose it. The title is locked to that
            match and refreshed from scratch.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={search} className="grid gap-3 sm:grid-cols-[1fr_6rem_9rem_auto] sm:items-end">
          <FormField label="Search">
            <Input value={q} onChange={(e) => setQ(e.target.value)} size="sm" autoComplete="off" />
          </FormField>
          <FormField label="Year">
            <Input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} size="sm" inputMode="numeric" />
          </FormField>
          <FormField label="Provider">
            <Select
              size="sm"
              value={provider}
              onValueChange={setProvider}
              options={[
                { value: 'default', label: 'Automatic' },
                { value: 'tmdb', label: 'TMDB' },
                { value: 'tvdb', label: 'TheTVDB', disabled: title.type === 'movie' },
              ]}
            />
          </FormField>
          <Button type="submit" size="sm" variant="secondary" leftIcon={<Search aria-hidden="true" />} className="h-9">
            Search
          </Button>
        </form>

        {applyError && (
          <Alert variant="danger" className="mt-4" title="The match was not applied">
            {applyError}
          </Alert>
        )}

        <div className="mt-4 max-h-[min(28rem,55dvh)] overflow-y-auto" aria-busy={candidates.isFetching || undefined} aria-live="polite">
          {candidates.isPending || (candidates.isFetching && !candidates.data) ? (
            <div className="grid gap-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : candidates.isError ? (
            <Alert
              variant={notConfigured ? 'warning' : 'danger'}
              title={notConfigured ? 'Metadata keys are not set up' : 'The search did not work'}
              className="max-sm:flex-wrap"
              action={
                // Phones: the button gets its own line instead of squeezing the text.
                <div className="shrink-0 max-sm:basis-full max-sm:pl-7.5">
                  {notConfigured ? (
                    <Button asChild size="sm" variant="secondary">
                      <Link href={adminSettingsHref('metadata')}>Add keys</Link>
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => void candidates.refetch()}>
                      Try again
                    </Button>
                  )}
                </div>
              }
            >
              {notConfigured
                ? 'Fix match searches TMDB and TheTVDB. Add an API key in Settings → Metadata, then try again.'
                : describeError(candidates.error, MATCH_ERRORS).message}
            </Alert>
          ) : candidates.data.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">
              Nothing found. Try the original title, another year, or the other provider.
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-2.5" aria-label="Search results">
              {candidates.data.map((c) => {
                const key = `${c.provider}-${c.providerId}`;
                const current = (c.provider === 'tmdb' && title.tmdbId === c.providerId) || (c.provider === 'tvdb' && title.tvdbId === c.providerId);
                return (
                  <li key={key} className="flex gap-3 rounded-lg border border-border bg-white/[0.02] p-3">
                    <div className="aspect-[2/3] w-16 shrink-0 overflow-hidden rounded-md bg-surface-elevated">
                      {c.posterUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- provider preview, not cached locally
                        <img src={c.posterUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
                      ) : (
                        <div className="flex size-full items-center justify-center text-subtle">
                          <ImageOff className="size-4" aria-hidden="true" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg">
                        {c.title}
                        {c.year ? <span className="font-normal text-muted"> ({c.year})</span> : null}
                      </p>
                      <p className="text-xs text-subtle">
                        {providerName(c.provider)} #{c.providerId} · {c.type === 'show' ? 'TV show' : 'Movie'}
                        {current ? ' · current match' : ''}
                      </p>
                      {c.overview && <p className="mt-1 line-clamp-2 text-sm text-muted">{c.overview}</p>}
                    </div>
                    <Button
                      size="sm"
                      className="self-center"
                      variant={current ? 'secondary' : 'primary'}
                      loading={applyingId === key}
                      disabled={apply.isPending && applyingId !== key}
                      onClick={() => choose(c)}
                      aria-label={`Use ${c.title}${c.year ? ` (${c.year})` : ''} from ${providerName(c.provider)}`}
                    >
                      Use this
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
