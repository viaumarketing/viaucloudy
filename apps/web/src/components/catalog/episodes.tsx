'use client';

import {
  formatComingSoon,
  formatDate,
  formatEpisodeCode,
  formatRuntime,
  formatSeasonName,
  isEpisodeWatched,
  useSeason,
} from '@viaucloudy/app-core';
import type { Episode, SeasonSummary, TitleDetail } from '@viaucloudy/contracts';
import { CalendarClock, CalendarDays, CircleCheck, Play } from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';
import { Badge, ErrorState, Select, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { Artwork } from './artwork';
import { useFromPath, watchHref } from './links';
import { ProgressBar } from './title-meta';

/** Season of a play target label ("Resume S2:E3" → 2), else null. */
export function seasonFromLabel(label: string | null | undefined): number | null {
  const match = /\bS(\d+):E\d+\b/.exec(label ?? '');
  return match?.[1] ? Number(match[1]) : null;
}

/** The season to open first: the one the Play button continues, else the first regular season. */
export function defaultSeason(detail: Pick<TitleDetail, 'seasons' | 'playTarget'>): number | null {
  const fromTarget = seasonFromLabel(detail.playTarget?.label);
  if (fromTarget !== null && detail.seasons.some((s) => s.seasonNumber === fromTarget)) return fromTarget;
  return (detail.seasons.find((s) => s.seasonNumber > 0) ?? detail.seasons[0])?.seasonNumber ?? null;
}

/** "Season 2" / its name, with "· Coming December 12" while the season (or the show) is scheduled. */
export function seasonLabel(season: SeasonSummary): string {
  const name = season.name || formatSeasonName(season.seasonNumber);
  const coming = formatComingSoon(season.availableFrom);
  return coming ? `${name} · ${coming}` : name;
}

export interface EpisodesProps {
  detail: TitleDetail;
  season: number;
  onSeasonChange: (season: number) => void;
}

/** Season picker + episode list (still, number, name, runtime, synopsis, progress, availability). */
export function Episodes({ detail, season, onSeasonChange }: EpisodesProps) {
  const headingId = useId();
  const query = useSeason(detail.id, season);
  const summary: SeasonSummary | undefined = detail.seasons.find((s) => s.seasonNumber === season);
  const nextEpisodeId = detail.playTarget?.episodeId ?? null;
  const data = query.data;
  const switching = query.isPlaceholderData;

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 id={headingId} className="font-display text-xl font-bold text-fg sm:text-2xl">
            Episodes
          </h2>
          {detail.seasons.length === 1 && summary && (
            <span className="text-sm text-muted">{seasonLabel(summary)}</span>
          )}
        </div>
        {detail.seasons.length > 1 && (
          <Select
            aria-label="Season"
            size="sm"
            value={String(season)}
            onValueChange={(v) => onSeasonChange(Number(v))}
            options={detail.seasons.map((s) => ({
              value: String(s.seasonNumber),
              label: seasonLabel(s),
              description: `${s.episodeCount} episode${s.episodeCount === 1 ? '' : 's'}`,
            }))}
            className="w-48"
          />
        )}
      </div>

      {query.isError ? (
        <ErrorState
          size="sm"
          error={query.error}
          title="We couldn’t load the episodes"
          onRetry={() => void query.refetch()}
          retrying={query.isRefetching}
        />
      ) : !data ? (
        <EpisodeListSkeleton count={summary?.episodeCount ?? 3} />
      ) : data.episodes.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface px-4 py-6 text-sm text-muted">
          No episodes in this season yet.
        </p>
      ) : (
        <ol
          aria-busy={switching || undefined}
          className={cn(
            'grid divide-y divide-border border-y border-border transition-opacity',
            switching && 'opacity-60',
          )}
        >
          {data.episodes.map((episode) => (
            <EpisodeItem key={episode.id} episode={episode} isNext={episode.id === nextEpisodeId} />
          ))}
        </ol>
      )}
    </section>
  );
}

function availabilityLabel(episode: Episode): string {
  if (episode.airDate) {
    const air = new Date(`${episode.airDate}T00:00:00`);
    if (air.getTime() > Date.now())
      return `Coming ${formatDate(air, { format: { weekday: 'short', month: 'short', day: 'numeric' } })}`;
  }
  return 'Not available yet';
}

function EpisodeItem({ episode, isNext }: { episode: Episode; isNext: boolean }) {
  const from = useFromPath();
  const code = formatEpisodeCode(episode.seasonNumber, episode.episodeNumber);
  const runtime = formatRuntime(episode.runtimeMinutes);
  const resumable = !episode.completed && (episode.positionMs ?? 0) > 0;
  const href = watchHref(episode.titleId, {
    episodeId: episode.id,
    positionMs: resumable ? episode.positionMs : null,
    from,
  });
  const progress = episode.completed ? 1 : (episode.progress ?? 0);
  // Scheduled by the operator: "Coming December 12" (release date of its season or show), not playable before.
  const comingSoon = episode.available ? '' : formatComingSoon(episode.availableFrom);

  const still = (
    <span className="relative block aspect-video overflow-hidden rounded-md bg-surface">
      <Artwork
        imageKey={episode.still}
        kind="still"
        sizes="(min-width: 640px) 14rem, 9rem"
        fallbackText={code}
        className="size-full"
      />
      {episode.available && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover/ep:bg-black/35">
          <span className="flex size-10 scale-90 items-center justify-center rounded-full border-2 border-white bg-black/50 opacity-0 transition-[opacity,transform] group-hover/ep:scale-100 group-hover/ep:opacity-100 group-focus-visible/ep:opacity-100">
            <Play className="size-4 fill-current text-white" aria-hidden="true" />
          </span>
        </span>
      )}
      {progress > 0 && (
        <span className="absolute inset-x-2 bottom-2">
          <ProgressBar
            value={progress}
            className="h-[3px]"
            label={isEpisodeWatched(episode) ? 'Watched' : undefined}
          />
        </span>
      )}
    </span>
  );

  const label = `${code}, ${episode.name}${runtime ? `, ${runtime}` : ''}${
    isEpisodeWatched(episode) ? ', watched' : resumable ? `, ${Math.round(progress * 100)}% watched` : ''
  }`;

  const extras = (
    <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
      {isNext && episode.available && (
        <Badge variant="info" size="sm">
          {resumable ? 'Continue' : 'Up next'}
        </Badge>
      )}
      {isEpisodeWatched(episode) && (
        <Badge variant="success" size="sm">
          <CircleCheck aria-hidden="true" />
          Watched
        </Badge>
      )}
      {comingSoon ? (
        <Badge variant="info" size="sm">
          <CalendarClock aria-hidden="true" />
          {comingSoon}
        </Badge>
      ) : (
        !episode.available && (
          <Badge variant="warning" size="sm">
            <CalendarDays aria-hidden="true" />
            {availabilityLabel(episode)}
          </Badge>
        )
      )}
    </div>
  );

  return (
    <li className={cn('px-2 py-4 sm:px-4 sm:py-5', isNext && 'bg-white/[0.04]')}>
      <div className="flex items-start gap-3 sm:gap-5">
        <span
          className={cn(
            'hidden w-8 shrink-0 pt-1 text-center font-display text-2xl font-bold sm:block',
            isNext ? 'text-fg' : 'text-subtle',
          )}
          aria-hidden="true"
        >
          {episode.episodeNumber}
        </span>
        <div className="w-36 shrink-0 sm:w-56">
          {episode.available ? (
            <Link
              href={href}
              aria-label={`Play ${label}`}
              className="group/ep focus-ring block rounded-md outline-offset-2"
            >
              {still}
            </Link>
          ) : (
            <div className="opacity-60">{still}</div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-col gap-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
            <h3 className="font-semibold text-fg">
              <span className="text-muted sm:hidden">{episode.episodeNumber}. </span>
              <span className="sr-only">{code} </span>
              {episode.name}
            </h3>
            {runtime && <span className="shrink-0 text-sm text-muted">{runtime}</span>}
          </div>
          {episode.overview && (
            <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted max-sm:hidden">
              {episode.overview}
            </p>
          )}
          <div className="hidden sm:block">{extras}</div>
        </div>
      </div>
      {episode.overview && (
        <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-muted sm:hidden">{episode.overview}</p>
      )}
      <div className="sm:hidden">{extras}</div>
    </li>
  );
}

function EpisodeListSkeleton({ count }: { count: number }) {
  return (
    <div aria-hidden="true" className="grid divide-y divide-border border-y border-border">
      {Array.from({ length: Math.min(Math.max(count, 1), 6) }, (_, i) => (
        <div
          key={i}
          className="grid grid-cols-[2rem_9rem_1fr] gap-3 px-2 py-4 sm:grid-cols-[2.5rem_14rem_1fr] sm:gap-5 sm:px-4"
        >
          <Skeleton className="h-6 w-5" />
          <Skeleton className="aspect-video" />
          <div className="grid content-start gap-2 max-sm:hidden">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
