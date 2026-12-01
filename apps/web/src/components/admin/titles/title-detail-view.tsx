'use client';

import {
  formatDate,
  formatEpisodeCode,
  formatMaturityLevel,
  formatPlaybackTime,
  formatRelativeTime,
  formatRuntime,
  isComingSoon,
  useAdminDetectMarkers,
  useAdminTitle,
  useAdminUpdateSeason,
  useAdminUpdateTitle,
  useApi,
  useRefreshTitleMetadata,
} from '@viaucloudy/app-core';
import type { AdminSeason, AdminTitleDetail } from '@viaucloudy/contracts';
import { ChevronDown, ExternalLink, Eye, EyeOff, Lock, LockOpen, RefreshCw, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
  Switch,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { AdminPage, DetailLoadError, Facts, Panel, PanelSkeleton, PosterThumb, StatusBadge } from '../admin-ui';
import { metadataStatusStyle } from '../format';
import { FixMatchDialog } from './fix-match-dialog';
import { ComingSoonBadge, SeasonSchedule, TitleReleaseDate } from './release-date';
import { TitleEditForm } from './title-edit-form';
import { TitleMediaFiles } from './title-media-files';
import { useDocumentTitle } from '@/components/catalog/use-document-title';

const providerLabel = (p: string | null) => (p === 'tvdb' ? 'TheTVDB' : p === 'tmdb' ? 'TMDB' : '—');

/** Admin → Titles → one title: metadata form, artwork, lock / hide, Fix match, Refresh, files and episodes. */
export function TitleDetailView({ titleId }: { titleId: string }) {
  const title = useAdminTitle(titleId);
  const back = { href: routes.adminTitles, label: 'Titles' };
  if (title.isPending) {
    return (
      <AdminPage title="Title" back={back}>
        <div className="grid gap-6 lg:grid-cols-3">
          <PanelSkeleton rows={8} className="lg:col-span-2" />
          <PanelSkeleton rows={5} />
        </div>
      </AdminPage>
    );
  }
  if (title.isError || !title.data) {
    return (
      <AdminPage title="Title" back={back}>
        <DetailLoadError error={title.error} noun="title" back={back} onRetry={() => void title.refetch()} retrying={title.isFetching} />
      </AdminPage>
    );
  }
  return <TitleDetail title={title.data} />;
}

function TitleDetail({ title }: { title: AdminTitleDetail }) {
  useDocumentTitle(`${title.title} · Admin`);
  const update = useAdminUpdateTitle();
  const refresh = useRefreshTitleMetadata();
  const detect = useAdminDetectMarkers();
  const { success, error } = useToast();
  const [matching, setMatching] = useState(false);
  const status = metadataStatusStyle(title.metadataStatus);

  const toggle = (input: { isLocked?: boolean; isHidden?: boolean }, message: string) =>
    update.mutate(
      { id: title.id, input },
      {
        onSuccess: () => success(message),
        onError: (err) => error('That did not work', describeError(err).message),
      },
    );
  const runRefresh = (force: boolean) =>
    refresh.mutate(
      { titleId: title.id, input: { force } },
      {
        onSuccess: () => success('Metadata refreshed', force ? 'Your edits were replaced by the provider data.' : undefined),
        onError: (err) => error('The refresh did not work', describeError(err).message),
      },
    );

  return (
    <AdminPage
      back={{ href: routes.adminTitles, label: 'Titles' }}
      title={
        <span className="flex items-center gap-4">
          <PosterThumb imageKey={title.images.poster} title={title.title} size="md" className="hidden sm:block" />
          <span className="min-w-0">
            {title.title}
            {title.year ? <span className="ml-2 font-semibold text-muted">({title.year})</span> : null}
          </span>
        </span>
      }
      meta={
        <>
          <StatusBadge status={status} size="md" />
          <Badge variant="outline">{title.type === 'show' ? 'TV show' : 'Movie'}</Badge>
          <Badge variant="outline">{title.libraryName}</Badge>
          {title.isLocked && (
            <Badge variant="info">
              <Lock aria-hidden="true" />
              Locked
            </Badge>
          )}
          {title.isHidden && (
            <Badge variant="neutral">
              <EyeOff aria-hidden="true" />
              Hidden from viewers
            </Badge>
          )}
          <ComingSoonBadge availableFrom={title.availableFrom} />
        </>
      }
      actions={
        <>
          <Button leftIcon={<Search aria-hidden="true" />} onClick={() => setMatching(true)}>
            Fix match
          </Button>
          <div className="inline-flex">
            <Button
              variant="secondary"
              className="rounded-r-none"
              loading={refresh.isPending}
              leftIcon={<RefreshCw aria-hidden="true" />}
              onClick={() => runRefresh(false)}
            >
              Refresh
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  className="rounded-l-none border-l border-white/10 px-2.5"
                  disabled={refresh.isPending}
                  aria-label="More refresh options"
                >
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => runRefresh(false)}>Refresh (keep my edits)</DropdownMenuItem>
                <DropdownMenuItem variant="danger" onSelect={() => runRefresh(true)}>
                  Refresh and replace my edits
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Button
            variant="secondary"
            leftIcon={title.isHidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            loading={update.isPending && update.variables?.input.isHidden !== undefined}
            onClick={() =>
              toggle({ isHidden: !title.isHidden }, title.isHidden ? `${title.title} is visible again` : `${title.title} is hidden from viewers`)
            }
          >
            {title.isHidden ? 'Unhide' : 'Hide'}
          </Button>
          <Button
            variant="secondary"
            leftIcon={title.isLocked ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}
            loading={update.isPending && update.variables?.input.isLocked !== undefined}
            onClick={() =>
              toggle(
                { isLocked: !title.isLocked },
                title.isLocked ? 'Unlocked: refreshes may update every field again' : 'Locked: refreshes only fill empty fields',
              )
            }
          >
            {title.isLocked ? 'Unlock' : 'Lock'}
          </Button>
          <Button asChild variant="ghost">
            <Link href={routes.title(title.id)}>
              View in app
              <ExternalLink aria-hidden="true" />
            </Link>
          </Button>
        </>
      }
    >
      {title.metadataStatus === 'unmatched' && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-muted">
          <p className="font-semibold text-fg">No metadata match</p>
          <p className="mt-0.5">
            TMDB / TheTVDB could not identify this {title.type === 'show' ? 'show' : 'movie'} from its folder name. Use{' '}
            <button type="button" onClick={() => setMatching(true)} className="focus-ring rounded font-semibold text-fg underline">
              Fix match
            </button>
            , or add the id to the folder name, e.g. <code className="font-mono text-fg">{'{tmdb-27205}'}</code>.
          </p>
        </div>
      )}
      {title.metadataStatus === 'failed' && (
        <div role="status" className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-sm text-muted">
          <p className="font-semibold text-fg">The last refresh failed</p>
          <p className="mt-0.5">The provider did not answer. It is retried daily; use Refresh to try now.</p>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Panel title="Details" description="What viewers see on the title page." className="lg:col-span-2">
          <TitleEditForm title={title} />
        </Panel>
        <div className="grid content-start gap-6">
          <Panel title="Release date" description="Schedule when viewers can start watching." id="release-date">
            <TitleReleaseDate title={title} />
          </Panel>
          <Panel title="Artwork">
            <ArtworkPreview title={title} />
          </Panel>
          <Panel title="Metadata">
            <Facts
              className="sm:grid-cols-1"
              items={[
                { label: 'Provider', value: providerLabel(title.metadataProvider) },
                {
                  label: 'Ids',
                  value:
                    [title.tmdbId && `TMDB ${title.tmdbId}`, title.tvdbId && `TheTVDB ${title.tvdbId}`, title.imdbId && `IMDb ${title.imdbId}`]
                      .filter(Boolean)
                      .join(' · ') || 'None yet',
                },
                {
                  label: 'Last refreshed',
                  value: title.metadataUpdatedAt ? formatRelativeTime(title.metadataUpdatedAt) : 'Never',
                },
                { label: 'Maturity', value: `${formatMaturityLevel(title.maturityLevel)}${title.contentRating ? ` · ${title.contentRating}` : ''}` },
                { label: 'Released', value: title.releaseDate ? formatDate(title.releaseDate) : '—' },
                { label: 'Runtime', value: formatRuntime(title.runtimeMinutes) || '—', hidden: title.type === 'show' },
                {
                  label: 'Seasons',
                  value: `${title.seasonCount} seasons · ${title.episodeCount} episodes`,
                  hidden: title.type !== 'show',
                },
                { label: 'Studios', value: title.studios.join(', ') || '—' },
                { label: 'Collections', value: title.collections.map((c) => c.name).join(', ') || '—' },
                { label: 'Folder', value: <span className="font-mono text-xs">{title.folderPath ?? '—'}</span> },
                { label: 'Added', value: formatDate(title.addedAt) },
              ]}
            />
          </Panel>
        </div>
      </div>

      <Panel
        title="Media files"
        description="What the scanner probed: container, codecs, resolution and dynamic range."
        id="media-files"
      >
        <TitleMediaFiles title={title} />
      </Panel>

      {title.type === 'show' && title.seasons.length > 0 && (
        <Panel
          title="Seasons & episodes"
          id="seasons"
          description="Episodes known from metadata, with their files and skip markers. Intros and credits are found after each scan; markers set by hand are kept. Schedule a season to show it as Coming Soon until its release date."
          actions={
            <Button
              variant="secondary"
              size="sm"
              loading={detect.isPending}
              onClick={() =>
                detect.mutate(title.id, {
                  onSuccess: ({ queued }) =>
                    success(
                      'Finding intros and credits',
                      `${queued} ${queued === 1 ? 'episode' : 'episodes'} queued. This runs in the background; reload in a few minutes.`,
                    ),
                  onError: (err) => error('Could not start detection', describeError(err).message),
                })
              }
            >
              Detect again
            </Button>
          }
        >
          <div className="grid gap-4">
            {title.seasons.map((season) => (
              <SeasonEpisodes key={season.id} season={season} />
            ))}
          </div>
        </Panel>
      )}

      <FixMatchDialog title={title} open={matching} onOpenChange={setMatching} />
    </AdminPage>
  );
}

function ArtworkPreview({ title }: { title: AdminTitleDetail }) {
  const api = useApi();
  const items = [
    { key: title.images.backdrop, label: 'Backdrop', wide: true, aspect: 'aspect-video', width: 780 },
    { key: title.images.poster, label: 'Poster', wide: false, aspect: 'aspect-[2/3]', width: 342 },
    { key: title.images.thumb, label: 'Card art', wide: false, aspect: 'aspect-video', width: 342 },
    { key: title.images.logo, label: 'Logo', wide: true, aspect: 'aspect-[3/1]', width: 500 },
  ];
  return (
    <div className="grid grid-cols-2 items-start gap-3">
      {items.map((item) => (
        <figure key={item.label} className={cn('m-0 grid gap-1', item.wide && 'col-span-2')}>
          <div className={cn('overflow-hidden rounded-md bg-surface-elevated ring-1 ring-border', item.aspect)}>
            {item.key ? (
              // eslint-disable-next-line @next/next/no-img-element -- artwork from the media server
              <img
                src={api.image(item.key, item.width) ?? ''}
                alt={`${item.label} of ${title.title}`}
                loading="lazy"
                className={cn('size-full', item.label === 'Logo' ? 'object-contain p-3' : 'object-cover')}
              />
            ) : (
              <div className="flex size-full items-center justify-center text-xs text-subtle">No {item.label.toLowerCase()}</div>
            )}
          </div>
          <figcaption className="text-xs text-subtle">{item.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

const MARKER_SOURCE = { manual: 'set by hand', chapters: 'from chapters', fingerprint: 'found from the audio' } as const;

/** "Hidden from viewers": the season and its episodes disappear for everyone but the admins (reversible). */
function SeasonVisibility({ season }: { season: AdminSeason }) {
  const update = useAdminUpdateSeason();
  const { success, error } = useToast();
  return (
    <div className="border-t border-border px-4 py-2.5">
      <Switch
        checked={season.isHidden}
        disabled={update.isPending}
        label="Hidden from viewers"
        description="Viewers do not see this season or its episodes anywhere (title page, Continue Watching, next episode, playback). Turn it off to show it again."
        onCheckedChange={(isHidden) =>
          update.mutate(
            { id: season.id, input: { isHidden } },
            {
              onSuccess: () => success(isHidden ? `${season.name} is hidden from viewers` : `${season.name} is visible to viewers again`),
              onError: (err) => error('The season was not changed', describeError(err).message),
            },
          )
        }
      />
    </div>
  );
}

function SeasonEpisodes({ season }: { season: AdminSeason }) {
  return (
    <details
      className="group rounded-lg border border-border"
      open={season.seasonNumber === 1 || isComingSoon(season.availableFrom)}
    >
      <summary className="focus-ring flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 hover:bg-white/[0.03]">
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn('font-semibold', season.isHidden ? 'text-muted line-through' : 'text-fg')}>{season.name}</span>
          {season.isHidden ? (
            <Badge variant="outline" size="sm">
              Hidden from viewers
            </Badge>
          ) : null}
          <ComingSoonBadge availableFrom={season.availableFrom} size="sm" />
        </span>
        <span className="flex items-center gap-3 text-xs text-muted">
          {season.availableEpisodeCount} of {season.episodeCount} episodes have files
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5">
        <span className="text-xs text-muted">
          {season.availableFrom && isComingSoon(season.availableFrom)
            ? 'Coming Soon: its episodes cannot be played before the release date.'
            : 'Released with the show. Set a date to release this season later.'}
        </span>
        <SeasonSchedule season={season} />
      </div>
      <SeasonVisibility season={season} />
      <ul className="divide-y divide-border border-t border-border">
        {season.episodes.map((ep) => (
          <li key={ep.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
            <span className="w-14 shrink-0 font-mono text-xs text-primary-hover">{formatEpisodeCode(ep.seasonNumber, ep.episodeNumber)}</span>
            <span className="min-w-0 flex-1 truncate text-fg">{ep.name}</span>
            <span className="text-xs text-muted">
              {ep.introStartMs != null && ep.introEndMs != null
                ? `Intro ${formatPlaybackTime(ep.introStartMs)}–${formatPlaybackTime(ep.introEndMs)}`
                : 'No intro marker'}
              {ep.creditsStartMs != null ? ` · Credits ${formatPlaybackTime(ep.creditsStartMs)}` : ''}
              {ep.markersSource ? ` · ${MARKER_SOURCE[ep.markersSource]}` : ''}
            </span>
            {ep.fileCount === 0 ? (
              <Badge variant="outline" size="sm">
                {ep.airDate && new Date(ep.airDate) > new Date() ? `Airs ${formatDate(ep.airDate)}` : 'No file'}
              </Badge>
            ) : (
              <Badge variant="success" size="sm">
                {ep.durationMs ? formatPlaybackTime(ep.durationMs) : `${ep.fileCount} file`}
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
