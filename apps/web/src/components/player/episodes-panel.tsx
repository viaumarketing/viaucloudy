'use client';

import { formatDate, formatRuntime, formatSeasonName, isEpisodeWatched, useSeason } from '@viaucloudy/app-core';
import type { Episode, TitleDetail } from '@viaucloudy/contracts';
import { CircleCheck, Play } from 'lucide-react';
import { useState } from 'react';
import { Artwork } from '@/components/catalog/artwork';
import { ProgressBar } from '@/components/catalog/title-meta';
import {
  Badge,
  ErrorState,
  Sheet,
  SheetContent,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';

export interface EpisodesPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: TitleDetail | undefined;
  currentEpisodeId: string | null;
  currentSeason: number | null;
  onPlay: (episode: Episode) => void;
  /** Where focus goes when the panel closes (the Episodes button after keyboard use; nowhere after a click). */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Season tabs + the season's episodes (progress, what is playing); picking one switches without leaving. */
export function EpisodesPanel({
  open,
  onOpenChange,
  detail,
  currentEpisodeId,
  currentSeason,
  onPlay,
  onCloseAutoFocus,
}: EpisodesPanelProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        onCloseAutoFocus={onCloseAutoFocus}
        side="right"
        title="Episodes"
        description={detail?.title}
        className="w-[min(28rem,calc(100vw-1.5rem))] bg-surface/97 backdrop-blur-xl"
      >
        {open && (
          <PanelBody
            detail={detail}
            currentEpisodeId={currentEpisodeId}
            currentSeason={currentSeason}
            onPlay={(episode) => {
              onOpenChange(false);
              onPlay(episode);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function initialSeason(detail: TitleDetail | undefined, current: number | null): number | null {
  if (!detail?.seasons.length) return current;
  if (current !== null && detail.seasons.some((s) => s.seasonNumber === current)) return current;
  return (detail.seasons.find((s) => s.seasonNumber > 0) ?? detail.seasons[0])?.seasonNumber ?? null;
}

function PanelBody({
  detail,
  currentEpisodeId,
  currentSeason,
  onPlay,
}: Omit<EpisodesPanelProps, 'open' | 'onOpenChange' | 'onCloseAutoFocus'>) {
  const [season, setSeason] = useState<number | null>(() => initialSeason(detail, currentSeason));
  const shown = season ?? initialSeason(detail, currentSeason);
  const query = useSeason(detail?.id, shown);
  const seasons = detail?.seasons ?? [];

  const list =
    !detail || (!query.data && !query.isError) ? (
      <ul className="grid gap-3" aria-label="Loading episodes">
        {Array.from({ length: 3 }, (_, i) => (
          <li key={i} className="flex gap-3">
            <Skeleton className="aspect-video w-32 shrink-0 rounded-md" />
            <div className="grid flex-1 content-start gap-2 pt-1">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </li>
        ))}
      </ul>
    ) : query.isError ? (
      <ErrorState
        size="sm"
        error={query.error}
        title="We couldn’t load the episodes"
        onRetry={() => void query.refetch()}
        retrying={query.isRefetching}
      />
    ) : query.data!.episodes.length === 0 ? (
      <p className="rounded-lg border border-border px-4 py-6 text-sm text-muted">No episodes in this season yet.</p>
    ) : (
      <ol
        aria-label={query.data!.season.name || formatSeasonName(query.data!.season.seasonNumber)}
        aria-busy={query.isPlaceholderData || undefined}
        className={cn('grid gap-1 transition-opacity', query.isPlaceholderData && 'opacity-60')}
      >
        {query.data!.episodes.map((episode) => (
          <EpisodeRow
            key={episode.id}
            episode={episode}
            current={episode.id === currentEpisodeId}
            onPlay={() => onPlay(episode)}
          />
        ))}
      </ol>
    );

  if (seasons.length <= 1) return list;
  return (
    <Tabs variant="pills" value={String(shown ?? '')} onValueChange={(v) => setSeason(Number(v))}>
      <TabsList aria-label="Seasons" className="max-w-full">
        {seasons.map((s) => (
          <TabsTrigger key={s.seasonNumber} value={String(s.seasonNumber)}>
            {s.name || formatSeasonName(s.seasonNumber)}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={String(shown ?? '')}>{list}</TabsContent>
    </Tabs>
  );
}

function availability(episode: Episode): string {
  if (episode.airDate) {
    const air = new Date(`${episode.airDate}T00:00:00`);
    if (air.getTime() > Date.now())
      return `Coming ${formatDate(air, { format: { weekday: 'short', month: 'short', day: 'numeric' } })}`;
  }
  return 'Not available yet';
}

function EpisodeRow({ episode, current, onPlay }: { episode: Episode; current: boolean; onPlay: () => void }) {
  const progress = episode.completed ? 1 : (episode.progress ?? 0);
  const runtime = formatRuntime(episode.runtimeMinutes);
  return (
    <li>
      <button
        type="button"
        onClick={onPlay}
        disabled={!episode.available || current}
        aria-current={current ? 'true' : undefined}
        className={cn(
          'focus-ring group/ep flex w-full gap-3 rounded-lg p-2 text-left transition-colors hover:bg-white/6 disabled:cursor-default',
          current && 'bg-white/8 hover:bg-white/8',
          !episode.available && 'opacity-60',
        )}
      >
        <span className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded-md bg-bg-alt sm:w-36">
          <Artwork
            imageKey={episode.still}
            kind="still"
            sizes="9rem"
            fallbackText={`E${episode.episodeNumber}`}
            className="size-full"
          />
          {episode.available && !current && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover/ep:bg-black/40">
              <Play
                className="size-7 fill-current text-white opacity-0 drop-shadow transition-opacity group-hover/ep:opacity-100 group-focus-visible/ep:opacity-100"
                aria-hidden="true"
              />
            </span>
          )}
          {progress > 0 && (
            <span className="absolute inset-x-1.5 bottom-1.5">
              <ProgressBar value={progress} className="h-[3px]" label={isEpisodeWatched(episode) ? 'Watched' : undefined} />
            </span>
          )}
        </span>
        <span className="grid min-w-0 flex-1 content-start gap-1">
          <span className="flex items-start justify-between gap-2">
            <span className="line-clamp-2 text-sm font-semibold text-fg">
              {episode.episodeNumber}. {episode.name}
            </span>
            {isEpisodeWatched(episode) && !current && (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-label="Watched" />
            )}
          </span>
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
            {current && (
              <Badge variant="info" size="sm">
                Now playing
              </Badge>
            )}
            {!episode.available ? <span>{availability(episode)}</span> : runtime && <span>{runtime}</span>}
          </span>
          {episode.overview && <span className="line-clamp-2 text-xs text-subtle">{episode.overview}</span>}
        </span>
      </button>
    </li>
  );
}
