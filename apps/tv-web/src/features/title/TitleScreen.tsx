import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import {
  formatQuality,
  isApiError,
  isEpisodeWatched,
  useRateTitle,
  useSeason,
  useSimilar,
  useTitle,
} from '@viaucloudy/app-core';
import type { CreditPerson, Episode, TitleCard, TitleDetail } from '@viaucloudy/contracts';
import { CalendarClock, Check, ChevronDown, Heart, ListVideo, Play, Plus, RefreshCw, RotateCcw, SearchX, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBackHandler, useRouter, useScreenFocus, useScreenMemory } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { ScrollArea } from '../../focus/ScrollArea';
import { ScrollRow } from '../../focus/ScrollRow';
import { languageName, metaLine, shortDate } from '../../lib/format';
import { paths } from '../../lib/router';
import { Artwork } from '../../ui/Artwork';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { ProgressBar, ScreenState, Skeleton } from '../../ui/Feedback';
import { useToast } from '../../ui/Toast';
import { Card, CARD_H, CARD_W } from '../browse/Card';
import { HeroBackdrop, HeroDetails } from '../browse/Hero';
import { useMyListToggle } from '../browse/useMyListToggle';
import { qualityOptions } from '../../player/quality';
import { episodeComingLabel, nextSeasonLabel, seasonComingLabel, titleComingLabel } from './comingSoon';
import { initialSeasonNumber } from './seasons';
import './title.css';

/** "52 min left" for a movie's resume point. */
export function minutesLeft(positionMs: number, runtimeMinutes: number): string {
  const left = Math.max(1, Math.round(runtimeMinutes - positionMs / 60_000));
  return `${left} min left`;
}

const RATINGS = [
  { value: 'down' as const, label: 'Not for me', icon: ThumbsDown },
  { value: 'up' as const, label: 'I like this', icon: ThumbsUp },
  { value: 'love' as const, label: 'Love this!', icon: Heart },
];

const EPISODE_W = 440;
const EPISODE_H = 248;

export const episodeKey = (episodeId: string) => `episodes:${episodeId}`;

/** A show the page lists episodes of (and offers the "Episodes" action for). */
const hasEpisodes = (title: Pick<TitleDetail, 'type' | 'seasons'>) => title.type === 'show' && title.seasons.length > 0;

/**
 * The action the title page starts on: Play / Resume, else — nothing playable yet ("Coming December 12" or "Not
 * available yet" in its place, neither focusable) — the first action there is: Episodes for a show, else My List.
 */
export function initialActionKey(title: Pick<TitleDetail, 'type' | 'seasons' | 'playTarget' | 'comingSoon'>, now: number = Date.now()): string {
  if (title.playTarget && !titleComingLabel(title, now)) return 'title-play';
  return hasEpisodes(title) ? 'title-episodes' : 'title-mylist';
}

/** GET /titles/{id}: details, Play / Resume, Start over, My List, rating, seasons & episodes, More like this, cast. */
export function TitleScreen({ titleId }: { titleId: string }) {
  const title = useTitle(titleId);
  const router = useRouter();
  // The error state's first button is "title-play" too; a title nothing can be played of yet starts on its first action.
  useScreenFocus(
    title.data ? initialActionKey(title.data) : 'title-play',
    title.isSuccess || (title.isError && !title.data),
    title.data ? 'content' : 'error',
  );

  if (title.isError && !title.data) {
    const missing = isApiError(title.error, 'not_found');
    return (
      <div className="screen">
        <ScreenState
          icon={missing ? SearchX : RefreshCw}
          title={missing ? 'This title isn’t available' : 'This title didn’t load'}
          message={missing ? 'It may have been removed, or it isn’t available on this profile.' : 'Check the connection to your server and try again.'}
          actions={
            <FocusGroup className="row" focusKey="title-error-actions">
              {missing ? null : <Button focusKey="title-play" label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={() => void title.refetch()} />}
              <Button focusKey={missing ? 'title-play' : undefined} label="Back" size="lg" onPress={() => router.back() || router.reset('/home')} />
            </FocusGroup>
          }
          testId="title-error"
        />
      </div>
    );
  }
  if (!title.data) return <TitleSkeleton />;
  return <TitleContent title={title.data} />;
}

function TitleContent({ title }: { title: TitleDetail }) {
  const router = useRouter();
  const isShow = hasEpisodes(title);
  const nextSeason = nextSeasonLabel(title);
  const [episodeTarget, setEpisodeTarget] = useState<string | null>(null);
  const best = qualityOptions(title.availableQualities, null, null)[0] ?? null;
  const facts = metaLine([
    best ? formatQuality(best) : null,
    title.audioLanguages.length ? `Audio: ${title.audioLanguages.slice(0, 3).map((l) => languageName(l)).join(', ')}` : null,
    title.subtitleLanguages.length ? `Subtitles: ${title.subtitleLanguages.slice(0, 3).map((l) => languageName(l)).join(', ')}` : null,
  ]);
  const cast = title.cast.slice(0, 4).map((p) => p.name);
  const leads = title.crew.filter((p) => p.role === 'director' || p.role === 'creator').slice(0, 2);

  return (
    <div className="screen title-screen" data-testid="title-screen" data-title={title.title}>
      <HeroBackdrop imageKey={title.images.backdrop ?? title.images.thumb} width={1920} />
      <div className="title-shade" aria-hidden="true" />
      <ScrollArea className="title-scroll" snapTopWithin={400} marginTop={140} marginBottom={90}>
        <section className="title-hero">
          <HeroDetails title={title} overview={title.overview} tagline={title.tagline} big />
          {nextSeason ? (
            <div className="title-next-season t-body" data-testid="title-next-season">
              <CalendarClock aria-hidden="true" size={28} strokeWidth={2.25} />
              <span>{nextSeason}</span>
            </div>
          ) : null}
          {facts ? <div className="title-facts t-body t-muted">{facts}</div> : null}
          <div className="title-credits t-body t-muted">
            {cast.length ? (
              <div>
                <span className="t-subtle">Starring </span>
                {cast.join(', ')}
              </div>
            ) : null}
            {leads.length ? (
              <div>
                <span className="t-subtle">{leads[0]!.role === 'creator' ? 'Created by ' : 'Directed by '}</span>
                {leads.map((p) => p.name).join(', ')}
              </div>
            ) : null}
          </div>
          <Actions
            title={title}
            onEpisodes={
              isShow
                ? () => {
                    if (episodeTarget) void setFocus(episodeKey(episodeTarget));
                    else void setFocus('episodes-row');
                  }
                : undefined
            }
          />
        </section>
        <div className="title-sections">
          {isShow ? <Seasons title={title} onTargetEpisode={setEpisodeTarget} /> : null}
          <MoreLikeThis title={title} onOpen={(card) => router.push(paths.title(card.id))} />
          <Credits people={[...title.cast, ...title.crew.filter((p) => p.role !== 'producer')]} onOpen={(id) => router.push(paths.person(id))} />
        </div>
      </ScrollArea>
    </div>
  );
}

function Actions({ title, onEpisodes }: { title: TitleDetail; onEpisodes?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const toggleMyList = useMyListToggle();
  const rate = useRateTitle();
  const [rating, setRating] = useState(false);
  const inMyList = title.userState.inMyList;
  const coming = titleComingLabel(title);
  // A scheduled title has nothing to play (whatever the play target says) until its release date.
  const target = coming ? null : title.playTarget;
  const current = title.userState.rating;
  const currentRating = RATINGS.find((option) => option.value === current);
  const from = router.getCurrent().path;

  const closeRating = useCallback(() => {
    setRating(false);
    // The choices replace the Rate button: give focus back to it.
    setTimeout(() => void setFocus('title-rate'), 0);
  }, []);
  useBackHandler(
    () => {
      closeRating();
      return true;
    },
    { enabled: rating },
  );

  const progress = title.userState.progress;
  const resumeHint =
    target && target.positionMs > 0 && progress && progress > 0 && progress < 1 && title.type === 'movie' && title.runtimeMinutes
      ? minutesLeft(target.positionMs, title.runtimeMinutes)
      : null;

  return (
    <div className="title-actions-wrap">
      <FocusGroup className="row title-actions" focusKey="title-actions" boundary={['right']}>
        {target ? (
          <Button
            focusKey="title-play"
            label={target.label}
            icon={Play}
            variant="primary"
            size="lg"
            onPress={() => router.push(paths.watch(title.id, { episodeId: target.episodeId, from }))}
            testId="title-play"
          />
        ) : coming ? (
          // Not a button: focus starts on (and Left stops at) the first action after it.
          <div className="title-coming" role="status" data-testid="title-coming-soon">
            <CalendarClock aria-hidden="true" strokeWidth={2.25} />
            <span>{coming}</span>
          </div>
        ) : (
          <Button label="Not available yet" size="lg" disabled testId="title-unavailable" />
        )}
        {target && target.positionMs > 0 ? (
          <Button
            label="Start over"
            icon={RotateCcw}
            size="lg"
            onPress={() => router.push(paths.watch(title.id, { episodeId: target.episodeId, t: 0, from }))}
            testId="title-start-over"
          />
        ) : null}
        {onEpisodes ? <Button focusKey="title-episodes" label="Episodes" icon={ListVideo} size="lg" onPress={onEpisodes} testId="title-episodes" /> : null}
        <Button
          focusKey="title-mylist"
          label={inMyList ? 'In My List' : 'My List'}
          icon={inMyList ? Check : Plus}
          size="lg"
          pressed={inMyList}
          onPress={() => toggleMyList(title)}
          testId="title-mylist"
        />
        {rating ? (
          RATINGS.map((option) => (
            <Button
              key={option.value}
              focusKey={`rate-${option.value}`}
              label={option.label}
              icon={option.icon}
              iconOnly
              size="lg"
              pressed={current === option.value}
              onPress={() => {
                const next = current === option.value ? null : option.value;
                rate.mutate({ titleId: title.id, rating: next }, { onError: () => toast('Your rating couldn’t be saved. Try again.') });
                toast(next ? `Rated: ${option.label}` : 'Rating removed');
                closeRating();
              }}
              testId={`rate-${option.value}`}
            />
          ))
        ) : (
          <Button
            focusKey="title-rate"
            label={currentRating ? currentRating.label : 'Rate'}
            icon={currentRating?.icon ?? ThumbsUp}
            size="lg"
            pressed={Boolean(currentRating)}
            onPress={() => {
              setRating(true);
              setTimeout(() => void setFocus(`rate-${current ?? 'up'}`), 0);
            }}
            testId="title-rate"
          />
        )}
      </FocusGroup>
      {resumeHint ? (
        <div className="title-resume">
          <ProgressBar value={progress ?? 0} className="title-resume-bar" />
          <span className="t-small t-muted">{resumeHint}</span>
        </div>
      ) : null}
      {rating ? <div className="t-small t-muted title-rate-hint">Choose a rating · Back to cancel</div> : null}
    </div>
  );
}

function Seasons({ title, onTargetEpisode }: { title: TitleDetail; onTargetEpisode: (episodeId: string | null) => void }) {
  const router = useRouter();
  const toast = useToast();
  const memory = useScreenMemory();
  const [seasonNumber, setSeasonNumber] = useState<number>(() => {
    const saved = memory.get('season');
    return saved !== undefined ? Number(saved) : initialSeasonNumber(title);
  });
  const season = useSeason(title.id, seasonNumber);
  const episodes = useMemo(
    () => (season.data && season.data.season.seasonNumber === seasonNumber ? season.data.episodes : []),
    [season.data, seasonNumber],
  );
  const target = title.playTarget;
  const targetIndex = Math.max(0, episodes.findIndex((e) => e.id === target?.episodeId));
  const focusIndex = Number(memory.get(`episode:${seasonNumber}`) ?? targetIndex);
  const targetEpisode = episodes[targetIndex] ?? episodes[0];
  const targetId = targetEpisode?.id ?? null;
  // "Episodes" (in the actions) moves focus to the episode Play continues.
  useEffect(() => onTargetEpisode(targetId), [targetId, onTargetEpisode]);

  const [menuOpen, setMenuOpen] = useState(false);
  const currentSeason = title.seasons.find((s) => s.seasonNumber === seasonNumber);
  const currentComing = currentSeason ? seasonComingLabel(currentSeason) : '';
  const selectSeason = (n: number) => {
    if (n === seasonNumber) return;
    setSeasonNumber(n);
    memory.set('season', String(n));
  };

  return (
    <section className="title-section" data-testid="title-seasons">
      <h2 className="t-h2 title-section-heading">Episodes</h2>
      {menuOpen ? (
        <Dialog title="Seasons" onClose={() => setMenuOpen(false)} initialFocusKey={`season-option-${seasonNumber}`} className="season-menu" testId="season-menu">
          <ScrollArea className="season-menu-list">
            {title.seasons.map((s) => {
              const coming = seasonComingLabel(s);
              const selected = s.seasonNumber === seasonNumber;
              const count = `${s.episodeCount} ${s.episodeCount === 1 ? 'episode' : 'episodes'}`;
              return (
                <Focusable
                  key={s.id}
                  focusKey={`season-option-${s.seasonNumber}`}
                  className={`season-option ${selected ? 'is-selected' : ''}`}
                  role="radio"
                  checked={selected}
                  onEnter={() => {
                    selectSeason(s.seasonNumber);
                    setMenuOpen(false);
                  }}
                  testId={`season-${s.seasonNumber}`}
                >
                  <span className="season-option-check" aria-hidden="true">
                    {selected ? <Check size={30} strokeWidth={3} /> : null}
                  </span>
                  <span className="season-option-label">
                    {s.name}
                    <span className="season-option-detail">{coming ? `${count} · ${coming}` : count}</span>
                  </span>
                </Focusable>
              );
            })}
          </ScrollArea>
        </Dialog>
      ) : null}
      {title.seasons.length > 1 ? (
        // A dropdown, not a row of tabs: any number of seasons fits (a row ran off the screen after about ten).
        <FocusGroup className="row season-tabs" focusKey="season-tabs" boundary={['right']}>
          <Focusable
            focusKey="season-picker"
            className="season-tab season-picker ring is-selected"
            onEnter={() => setMenuOpen(true)}
            role="button"
            label={`${currentSeason?.name ?? `Season ${seasonNumber}`}, ${currentSeason?.episodeCount ?? 0} episodes${currentComing ? `, ${currentComing}` : ''}. Choose a season`}
            testId="season-picker"
          >
            <span>{currentSeason?.name ?? `Season ${seasonNumber}`}</span>
            <span className="season-count">{currentSeason?.episodeCount ?? 0}</span>
            {currentComing ? <span className="season-coming">{currentComing}</span> : null}
            <ChevronDown size={30} strokeWidth={2.5} aria-hidden="true" />
          </Focusable>
          <span className="t-body t-muted season-total">{`${title.seasons.length} seasons`}</span>
        </FocusGroup>
      ) : (
        <div className="t-body t-muted season-single" data-testid="season-single">
          {metaLine([title.seasons[0]?.name, title.seasons[0] ? seasonComingLabel(title.seasons[0]) : null])}
        </div>
      )}
      <div className="scroll-row-clip episode-clip">
        {season.isError && episodes.length === 0 ? (
          <div className="episode-message t-body t-muted">
            These episodes didn’t load.{' '}
            <Button label="Try again" icon={RefreshCw} size="sm" onPress={() => void season.refetch()} focusKey="episodes-retry" />
          </div>
        ) : episodes.length === 0 ? (
          <div className="row" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i}>
                <Skeleton width={EPISODE_W} height={EPISODE_H} />
                <Skeleton width={300} height={30} style={{ marginTop: 16 }} />
              </div>
            ))}
          </div>
        ) : (
          <ScrollRow
            key={seasonNumber}
            items={episodes}
            getKey={(e) => e.id}
            focusKeyPrefix="episodes"
            itemWidth={EPISODE_W}
            height={EPISODE_H + 170}
            initialIndex={Math.min(focusIndex, episodes.length - 1)}
            onFocusIndex={(i) => memory.set(`episode:${seasonNumber}`, String(i))}
            label={`Episodes of ${title.seasons.find((s) => s.seasonNumber === seasonNumber)?.name ?? 'this season'}`}
            testId="episodes"
            renderItem={(episode, _i, focusKey, onFocused) => (
              <EpisodeCard
                episode={episode}
                focusKey={focusKey}
                onFocused={onFocused}
                onPress={() => router.push(paths.watch(title.id, { episodeId: episode.id, from: router.getCurrent().path }))}
                onNotice={toast}
              />
            )}
          />
        )}
      </div>
    </section>
  );
}

function EpisodeCard({
  episode,
  focusKey,
  onFocused,
  onPress,
  onNotice,
}: {
  episode: Episode;
  focusKey: string;
  onFocused: () => void;
  onPress: () => void;
  /** A short notice (toast) for OK on an episode that cannot be played yet. */
  onNotice: (message: string) => void;
}) {
  const upcoming = !episode.available;
  // Scheduled by the operator ("Coming December 12"), else announced with an air date ("Coming Dec 3").
  const scheduled = episodeComingLabel(episode);
  const date = upcoming && !scheduled ? shortDate(episode.airDate) : null;
  const upcomingLabel = upcoming ? (scheduled ?? (date ? `Coming ${date}` : 'Coming soon')) : null;
  const meta = metaLine([`E${episode.episodeNumber}`, episode.runtimeMinutes ? `${episode.runtimeMinutes} min` : null, upcomingLabel]);
  const progress = episode.completed ? 1 : episode.progress;
  const watched = isEpisodeWatched(episode);
  return (
    <Focusable
      focusKey={focusKey}
      className={`episode ${upcoming ? 'is-upcoming' : ''}`}
      onFocused={onFocused}
      // Not playable yet: OK never starts playback; a scheduled one says when it will.
      onEnter={upcoming ? (scheduled ? () => onNotice(`Episode ${episode.episodeNumber} · ${scheduled}`) : undefined) : onPress}
      label={`Episode ${episode.episodeNumber}, ${episode.name}${upcomingLabel ? `, ${upcomingLabel}` : ''}${watched ? ', watched' : ''}`}
      testId={`episode-${episode.episodeNumber}`}
    >
      <div className="episode-still ring">
        <Artwork imageKey={episode.still} width={EPISODE_W} fallbackLabel={episode.name} />
        {progress && progress > 0 ? <ProgressBar value={progress} className="episode-progress" /> : null}
        {watched ? (
          <span className="episode-watched" aria-hidden="true">
            <Check size={22} strokeWidth={3} />
          </span>
        ) : null}
        {upcomingLabel ? <span className="badge badge-highlight episode-badge">{upcomingLabel}</span> : null}
      </div>
      <div className="episode-name t-ellipsis">{`${episode.episodeNumber}. ${episode.name}`}</div>
      <div className="episode-meta t-small t-subtle">{meta}</div>
      {episode.overview ? <div className="episode-overview t-small t-muted t-clamp-2">{episode.overview}</div> : null}
    </Focusable>
  );
}

function MoreLikeThis({ title, onOpen }: { title: TitleDetail; onOpen: (card: TitleCard) => void }) {
  const similar = useSimilar(title.id, { limit: 20 });
  const toggleMyList = useMyListToggle();
  const items = similar.data ?? [];
  if (similar.isSuccess && items.length === 0) return null;
  return (
    <section className="title-section" data-testid="title-similar">
      <h2 className="t-h2 title-section-heading">More like this</h2>
      <div className="scroll-row-clip">
        {items.length === 0 ? (
          <div className="row" aria-busy="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} width={CARD_W} height={CARD_H} />
            ))}
          </div>
        ) : (
          <ScrollRow
            items={items}
            getKey={(c) => c.id}
            focusKeyPrefix="similar"
            itemWidth={CARD_W}
            height={CARD_H + 56}
            label="More like this"
            testId="similar"
            renderItem={(card, _i, focusKey, onFocused) => (
              <>
                <Card item={card} focusKey={focusKey} onFocused={onFocused} onPress={onOpen} onLongPress={toggleMyList} />
                <div className="grid-item-title t-ellipsis" aria-hidden="true">
                  {card.title}
                </div>
              </>
            )}
          />
        )}
      </div>
    </section>
  );
}

function Credits({ people, onOpen }: { people: CreditPerson[]; onOpen: (personId: string) => void }) {
  // One chip per person (someone may both write and direct).
  const unique = useMemo(() => {
    const seen = new Map<string, CreditPerson>();
    for (const p of people) if (!seen.has(p.id)) seen.set(p.id, p);
    return [...seen.values()].slice(0, 24);
  }, [people]);
  if (unique.length === 0) return null;
  return (
    <section className="title-section title-section-last" data-testid="title-credits">
      <h2 className="t-h2 title-section-heading">Cast &amp; crew</h2>
      <div className="scroll-row-clip">
        <ScrollRow
          items={unique}
          getKey={(p) => p.id}
          focusKeyPrefix="people"
          itemWidth={240}
          gap={24}
          height={330}
          label="Cast and crew"
          testId="people"
          renderItem={(person, _i, focusKey, onFocused) => <PersonChip person={person} focusKey={focusKey} onFocused={onFocused} onPress={() => onOpen(person.id)} />}
        />
      </div>
    </section>
  );
}

const ROLE_LABEL: Record<CreditPerson['role'], string> = {
  cast: 'Cast',
  director: 'Director',
  creator: 'Creator',
  writer: 'Writer',
  producer: 'Producer',
};

export function PersonChip({
  person,
  focusKey,
  onFocused,
  onPress,
}: {
  person: { id: string; name: string; profileImage: string | null; character?: string | null; role?: CreditPerson['role'] };
  focusKey: string;
  onFocused?: () => void;
  onPress: () => void;
}) {
  const subtitle = person.character ?? (person.role ? ROLE_LABEL[person.role] : null);
  return (
    <Focusable focusKey={focusKey} className="person-chip" onFocused={onFocused} onEnter={onPress} label={`${person.name}${subtitle ? `, ${subtitle}` : ''}`}>
      <div className="person-photo ring">
        <Artwork imageKey={person.profileImage} width={185} fallbackLabel={person.name.split(' ').map((w) => w[0]).join('').slice(0, 2)} />
      </div>
      <div className="person-name t-clamp-2">{person.name}</div>
      {subtitle ? <div className="person-role t-small t-subtle t-ellipsis">{subtitle}</div> : null}
    </Focusable>
  );
}

function TitleSkeleton() {
  return (
    <div className="screen title-screen" aria-busy="true" data-testid="title-loading">
      <div className="title-hero">
        <Skeleton width={760} height={140} />
        <Skeleton width={540} height={36} style={{ marginTop: 28 }} />
        <Skeleton width={900} height={36} style={{ marginTop: 28 }} />
        <Skeleton width={860} height={36} style={{ marginTop: 14 }} />
        <Skeleton width={700} height={36} style={{ marginTop: 14 }} />
        <div className="row" style={{ marginTop: 48 }}>
          <Skeleton width={260} height={84} />
          <Skeleton width={240} height={84} />
          <Skeleton width={200} height={84} />
        </div>
      </div>
    </div>
  );
}
