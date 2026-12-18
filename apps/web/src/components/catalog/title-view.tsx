'use client';

import {
  formatDate,
  formatMaturityLevel,
  formatQuality,
  formatTitleYears,
  useGenres,
  useSession,
  useSimilar,
  useTitle,
} from '@vyntrix/app-core';
import type { TitleDetail } from '@vyntrix/contracts';
import { CalendarClock, Captions, Film, Languages, Play, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { Button, EmptyState, ErrorState, Skeleton, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes, withParams } from '@/lib/routes';
import { MyListButton, RatingControl } from './actions';
import { Artwork } from './artwork';
import styles from './catalog.module.css';
import { GUTTER } from './catalog-row';
import { defaultSeason, Episodes } from './episodes';
import { genreSlugFor, isMissingResource, playTargetHref, useFromPath, watchHref } from './links';
import { PeopleLinks, PersonTile, roleLabel } from './people';
import {
  bestQuality,
  CardBadge,
  ComingSoonLabel,
  lengthLabel,
  MaturityBadge,
  nextSeasonComingLabel,
  ProgressBar,
  QualityBadge,
  titleComingSoonLabel,
} from './title-meta';
import { TitleGrid, TitleGridSkeleton } from './title-grid';
import { usePrefersReducedMotion } from './use-media';
import { useDocumentTitle } from './use-document-title';

const displayName = (type: 'language' | 'region', code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type }).of(type === 'region' ? code.toUpperCase() : code) ?? code;
  } catch {
    return code;
  }
};

const joinList = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** True inside the title modal (intercepted /title/{id} over a browse page). */
const ModalContext = createContext(false);

/** Page padding: the streaming gutter on the page, a tighter one inside the modal. */
function usePad() {
  return useContext(ModalContext) ? 'px-5 sm:px-10' : GUTTER;
}

/**
 * /title/{id}: loads the details and renders the page (or a friendly not-available / error state). `modal`
 * renders the same details sized for the title modal.
 */
export function TitleView({
  id,
  initialSeason,
  modal = false,
}: {
  id: string;
  initialSeason?: number | null;
  modal?: boolean;
}) {
  return (
    <ModalContext.Provider value={modal}>
      <TitleViewContent id={id} initialSeason={initialSeason ?? null} modal={modal} />
    </ModalContext.Provider>
  );
}

function TitleViewContent({
  id,
  initialSeason,
  modal,
}: {
  id: string;
  initialSeason: number | null;
  modal: boolean;
}) {
  const title = useTitle(id);
  const { isKidsProfile } = useSession();
  useDocumentTitle(title.data?.title);

  if (title.isPending) return <TitleSkeleton modal={modal} />;
  if (title.isError) {
    // 404, or 400 for a malformed id (a mistyped or truncated link): nothing to retry.
    const notFound = isMissingResource(title.error);
    return (
      <div className={cn(modal ? 'px-5 py-10' : 'pt-28', !modal && GUTTER)}>
        {notFound ? (
          <EmptyState
            size="lg"
            icon={<Film aria-hidden="true" />}
            title="This title isn’t available"
            description={
              isKidsProfile
                ? 'It isn’t available on this profile. Ask a grown-up, or find something else to watch.'
                : 'It may have been removed from the library, or it isn’t available on this profile or with your access.'
            }
            action={
              <Button asChild>
                <Link href={isKidsProfile ? routes.kids : routes.browse}>Browse titles</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            size="lg"
            error={title.error}
            title="We couldn’t load this title"
            onRetry={() => void title.refetch()}
            retrying={title.isRefetching}
          />
        )}
      </div>
    );
  }
  return <TitleDetails detail={title.data} initialSeason={initialSeason} />;
}

function TitleDetails({ detail, initialSeason }: { detail: TitleDetail; initialSeason: number | null }) {
  const pathname = usePathname();
  const [season, setSeason] = useState<number | null>(
    initialSeason !== null && detail.seasons.some((s) => s.seasonNumber === initialSeason)
      ? initialSeason
      : null,
  );
  const currentSeason = season ?? defaultSeason(detail);
  const changeSeason = (n: number) => {
    setSeason(n);
    // Remembered in the URL (refresh / share keep the season) without a server round trip.
    window.history.replaceState(window.history.state, '', withParams(pathname, { season: String(n) }));
  };
  const isShow = detail.type === 'show';
  const pad = usePad();

  return (
    <article className="pb-8">
      <TitleHero detail={detail} />
      <div className={cn('relative z-10 mt-8 grid grid-cols-1 gap-12 sm:gap-14', pad)}>
        {isShow && currentSeason !== null && (
          <Episodes detail={detail} season={currentSeason} onSeasonChange={changeSeason} />
        )}
        {isShow && currentSeason === null && (
          <p className="rounded-lg border border-border bg-surface px-4 py-6 text-sm text-muted">
            Episodes will appear here as soon as they are added to the library.
          </p>
        )}
        <MoreLikeThis detail={detail} />
        <CastAndCrew detail={detail} />
        <About detail={detail} />
      </div>
    </article>
  );
}

/** Everything the hero shows, computed once for both layouts (page and modal). */
function useHeroModel(detail: TitleDetail) {
  const from = useFromPath();
  const { profile } = useSession();
  const reduced = usePrefersReducedMotion();
  const comingSoon = titleComingSoonLabel(detail, detail.playTarget);
  // A scheduled title cannot be played before its release date, whatever the server suggested.
  const target = comingSoon ? null : detail.playTarget;
  return {
    from,
    motion: (profile?.autoplayPreviews ?? true) && !reduced,
    target,
    comingSoon,
    nextSeason: nextSeasonComingLabel(detail),
    resume: target ? /^resume/i.test(target.label) : false,
    progress: detail.userState.progress ?? 0,
  };
}

function HeroBackdrop({ detail, motion, modal }: { detail: TitleDetail; motion: boolean; modal: boolean }) {
  return (
    <>
      <div className={cn('absolute inset-0', motion && styles.kenBurns)}>
        <Artwork
          imageKey={detail.images.backdrop ?? detail.images.thumb}
          kind="backdrop"
          sizes={modal ? '(min-width: 1024px) 64rem, 100vw' : '100vw'}
          priority
          fallbackText=""
          className="size-full"
        />
      </div>
      {!modal && <div className="absolute inset-0 hidden bg-[var(--vc-gradient-hero-side)] md:block" />}
      <div className={cn('absolute inset-x-0 bottom-0 bg-hero-fade', modal ? 'h-3/5' : 'h-3/5 md:h-1/2')} />
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/60 to-transparent" />
    </>
  );
}

function HeroHeading({ detail, id, modal }: { detail: TitleDetail; id: string; modal: boolean }) {
  const text = (
    <span
      className={cn(
        'font-display font-extrabold tracking-tight text-white drop-shadow-lg',
        modal ? 'text-3xl sm:text-4xl' : 'text-3xl sm:text-5xl',
      )}
    >
      {detail.title}
    </span>
  );
  return (
    <h1 id={id} className="w-full">
      {detail.images.logo ? (
        <Artwork
          imageKey={detail.images.logo}
          kind="logo"
          fit="contain"
          alt={detail.title}
          sizes="40vw"
          priority
          className={cn(
            'w-full drop-shadow-[0_4px_24px_rgb(0_0_0/0.5)]',
            modal ? 'h-[clamp(3.5rem,9vw,7rem)] max-w-[24rem]' : 'h-[clamp(4rem,10vw,9rem)] max-w-[30rem]',
          )}
          fallback={text}
        />
      ) : (
        text
      )}
    </h1>
  );
}

function HeroMeta({ detail }: { detail: TitleDetail }) {
  const years = formatTitleYears(detail);
  const length = lengthLabel(detail);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium text-fg/90">
      {years && <span>{years}</span>}
      <MaturityBadge level={detail.maturityLevel} rating={detail.contentRating} />
      {length && <span>{length}</span>}
      <QualityBadge qualities={detail.availableQualities} />
      {detail.subtitleLanguages.length > 0 && (
        <Tooltip
          content={`Subtitles: ${joinList(detail.subtitleLanguages.map((l) => displayName('language', l)))}`}
        >
          <span tabIndex={0} className="focus-ring inline-flex rounded-sm text-fg/80">
            <Captions className="size-5" aria-hidden="true" />
            <span className="sr-only">Subtitles available</span>
          </span>
        </Tooltip>
      )}
      {detail.audioLanguages.length > 1 && (
        <Tooltip content={`Audio: ${joinList(detail.audioLanguages.map((l) => displayName('language', l)))}`}>
          <span tabIndex={0} className="focus-ring inline-flex rounded-sm text-fg/80">
            <Languages className="size-5" aria-hidden="true" />
            <span className="sr-only">Several audio languages</span>
          </span>
        </Tooltip>
      )}
    </div>
  );
}

function HeroActions({ detail, model }: { detail: TitleDetail; model: ReturnType<typeof useHeroModel> }) {
  const { target, resume, from, comingSoon } = model;
  return (
    <div className="flex w-full flex-wrap items-center gap-3">
      {comingSoon ? (
        <ComingSoonLabel className="max-sm:flex-1">{comingSoon}</ComingSoonLabel>
      ) : target ? (
        <Button
          asChild
          size="lg"
          className="bg-white text-bg shadow-none hover:bg-white/85 active:bg-white/75 max-sm:flex-1"
        >
          <Link href={playTargetHref(target, from)} aria-label={`${target.label}: ${detail.title}`}>
            <Play className="fill-current" aria-hidden="true" />
            {target.label}
          </Link>
        </Button>
      ) : (
        <Button size="lg" disabled className="max-sm:flex-1">
          Not available yet
        </Button>
      )}
      {target && resume && (
        <Button asChild size="lg" variant="secondary" className="max-sm:flex-1">
          <Link
            href={watchHref(detail.id, { episodeId: target.episodeId, startOver: true, from })}
            aria-label={`Start ${detail.title} over`}
          >
            <RotateCcw aria-hidden="true" />
            Start over
          </Link>
        </Button>
      )}
      <div className="flex items-center gap-3">
        <MyListButton title={detail} size="lg" />
        <RatingControl title={detail} variant="full" />
      </div>
    </div>
  );
}

/** "Season 2 · Coming December 12" under the heading of a show that announces its next season. */
function HeroNextSeason({ model }: { model: ReturnType<typeof useHeroModel> }) {
  if (!model.nextSeason || model.comingSoon) return null;
  return (
    <p className="inline-flex items-center gap-2 text-sm font-semibold text-fg/90">
      <CalendarClock className="size-4 text-primary-hover" aria-hidden="true" />
      {model.nextSeason}
    </p>
  );
}

function HeroProgress({ model }: { model: ReturnType<typeof useHeroModel> }) {
  if (!model.resume || model.progress <= 0) return null;
  return (
    <div className="flex w-full max-w-sm items-center gap-3 text-xs text-muted">
      <ProgressBar value={model.progress} className="flex-1" />
      <span>{Math.round(model.progress * 100)}% watched</span>
    </div>
  );
}

function HeroSynopsis({ detail, clamp }: { detail: TitleDetail; clamp: boolean }) {
  return (
    <>
      {detail.tagline && (
        <p className="font-display text-base font-semibold text-fg/90 italic">{detail.tagline}</p>
      )}
      {detail.overview && (
        <p className={cn('max-w-[65ch] text-base leading-relaxed text-fg/85', clamp && 'md:line-clamp-4')}>
          {detail.overview}
        </p>
      )}
    </>
  );
}

function HeroCredits({ detail }: { detail: TitleDetail }) {
  const genres = useGenres('all');
  const crewLead = detail.crew.filter((c) => c.role === (detail.type === 'show' ? 'creator' : 'director'));
  return (
    <div className="grid content-start gap-1 text-sm text-muted">
      {detail.cast.length > 0 && (
        <p>
          <span className="text-subtle">Starring </span>
          <PeopleLinks people={detail.cast} max={3} />
        </p>
      )}
      {crewLead.length > 0 && (
        <p>
          <span className="text-subtle">{detail.type === 'show' ? 'Created by ' : 'Directed by '}</span>
          <PeopleLinks people={crewLead} max={2} />
        </p>
      )}
      {detail.genres.length > 0 && (
        <p>
          <span className="text-subtle">Genres </span>
          <GenreLinks names={detail.genres} slugs={genres.data} />
        </p>
      )}
    </div>
  );
}

function TitleHero({ detail }: { detail: TitleDetail }) {
  const headingId = useId();
  const model = useHeroModel(detail);
  const modal = useContext(ModalContext);

  if (modal) {
    // Inside the modal: artwork with the logo and actions, synopsis and credits side by side below it.
    return (
      <section aria-labelledby={headingId} className="relative">
        <div className="relative aspect-video overflow-hidden">
          <HeroBackdrop detail={detail} motion={model.motion} modal />
        </div>
        <div className="relative z-10 -mt-20 grid gap-4 px-5 sm:-mt-32 sm:px-10">
          {detail.badge && <CardBadge className="w-fit text-[0.6875rem]">{detail.badge}</CardBadge>}
          <HeroHeading detail={detail} id={headingId} modal />
          <HeroNextSeason model={model} />
          <HeroActions detail={detail} model={model} />
          <HeroProgress model={model} />
          <div className="mt-2 grid gap-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] sm:gap-10">
            <div className="grid content-start gap-3">
              <HeroMeta detail={detail} />
              <HeroSynopsis detail={detail} clamp={false} />
            </div>
            <HeroCredits detail={detail} />
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className="relative">
      <div className="relative h-[56.25vw] max-h-[88vh] min-h-[240px] overflow-hidden md:min-h-[600px]">
        <HeroBackdrop detail={detail} motion={model.motion} modal={false} />
      </div>
      <div
        className={cn(
          'relative z-10 -mt-16 sm:-mt-24 md:absolute md:inset-x-0 md:bottom-[8%] md:mt-0',
          GUTTER,
        )}
      >
        <div
          className={cn(
            'flex max-w-2xl flex-col items-start gap-4 md:max-w-[min(42rem,52vw)]',
            styles.riseIn,
          )}
        >
          {detail.badge && <CardBadge className="text-[0.6875rem]">{detail.badge}</CardBadge>}
          <HeroHeading detail={detail} id={headingId} modal={false} />
          <HeroMeta detail={detail} />
          <HeroNextSeason model={model} />
          <HeroActions detail={detail} model={model} />
          <HeroProgress model={model} />
          <HeroSynopsis detail={detail} clamp />
          <HeroCredits detail={detail} />
        </div>
      </div>
    </section>
  );
}

function GenreLinks({ names, slugs }: { names: string[]; slugs: Parameters<typeof genreSlugFor>[1] }) {
  return (
    <>
      {names.map((name, i) => {
        const slug = genreSlugFor(name, slugs);
        return (
          <span key={name}>
            {slug ? (
              <Link
                href={routes.genre(slug)}
                className="focus-ring rounded-sm text-fg/90 hover:text-fg hover:underline"
              >
                {name}
              </Link>
            ) : (
              <span className="text-fg/90">{name}</span>
            )}
            {i < names.length - 1 ? ', ' : ''}
          </span>
        );
      })}
    </>
  );
}

function SectionHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="mb-4 font-display text-xl font-bold text-fg sm:text-2xl">
      {children}
    </h2>
  );
}

function MoreLikeThis({ detail }: { detail: TitleDetail }) {
  const headingId = useId();
  const similar = useSimilar(detail.id, { limit: 12 });
  const modal = useContext(ModalContext);
  if (similar.isError || (similar.isSuccess && similar.data.length === 0)) return null;
  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>More like this</SectionHeading>
      {similar.data ? (
        <TitleGrid
          id={`similar:${detail.id}`}
          items={similar.data}
          label={`Titles like ${detail.title}`}
          maxColumns={modal ? 3 : undefined}
          previews={!modal}
        />
      ) : (
        <TitleGridSkeleton count={6} maxColumns={modal ? 3 : undefined} />
      )}
    </section>
  );
}

function CastAndCrew({ detail }: { detail: TitleDetail }) {
  const headingId = useId();
  const people = [
    ...detail.cast.map((p) => ({ person: p, detail: p.character })),
    ...detail.crew.map((p) => ({ person: p, detail: roleLabel(p.role) })),
  ];
  // The same person can be credited twice (e.g. writer and director): one tile, both jobs.
  const merged = new Map<string, { person: (typeof people)[number]['person']; details: string[] }>();
  for (const { person, detail: d } of people) {
    const entry = merged.get(person.id) ?? { person, details: [] };
    if (d && !entry.details.includes(d)) entry.details.push(d);
    merged.set(person.id, entry);
  }
  if (merged.size === 0) return null;
  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>Cast &amp; crew</SectionHeading>
      <ul className="scrollbar-none -mx-4 flex gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:gap-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
        {[...merged.values()].map(({ person, details }) => (
          <li key={person.id}>
            <PersonTile person={person} detail={details.join(' · ')} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function About({ detail }: { detail: TitleDetail }) {
  const headingId = useId();
  const genres = useGenres('all');
  const byRole = (role: string) => detail.crew.filter((c) => c.role === role);
  const rows: Array<[string, ReactNode]> = [];
  if (detail.cast.length) rows.push(['Cast', <PeopleLinks key="c" people={detail.cast} />]);
  for (const [role, label] of [
    ['creator', 'Created by'],
    ['director', 'Directed by'],
    ['writer', 'Written by'],
    ['producer', 'Produced by'],
  ] as const) {
    const people = byRole(role);
    if (people.length) rows.push([label, <PeopleLinks key={role} people={people} />]);
  }
  if (detail.genres.length)
    rows.push(['Genres', <GenreLinks key="g" names={detail.genres} slugs={genres.data} />]);
  rows.push([
    'Maturity rating',
    <span key="m" className="inline-flex flex-wrap items-center gap-2">
      <MaturityBadge level={detail.maturityLevel} rating={detail.contentRating} />
      <span>{formatMaturityLevel(detail.maturityLevel)}</span>
    </span>,
  ]);
  if (detail.releaseDate)
    rows.push([
      detail.type === 'show' ? 'First aired' : 'Released',
      formatDate(`${detail.releaseDate}T12:00:00`),
    ]);
  if (detail.type === 'show' && detail.status) rows.push(['Status', detail.status]);
  if (detail.originalTitle && detail.originalTitle !== detail.title)
    rows.push(['Original title', detail.originalTitle]);
  if (detail.studios.length)
    rows.push([detail.type === 'show' ? 'Network & studio' : 'Studio', detail.studios.join(', ')]);
  if (detail.countries.length)
    rows.push(['Country', joinList(detail.countries.map((c) => displayName('region', c)))]);
  const best = bestQuality(detail.availableQualities);
  if (best) rows.push(['Video', `Up to ${formatQuality(best, 'long')}`]);
  if (detail.audioLanguages.length)
    rows.push(['Audio', joinList(detail.audioLanguages.map((l) => displayName('language', l)))]);
  if (detail.subtitleLanguages.length)
    rows.push(['Subtitles', joinList(detail.subtitleLanguages.map((l) => displayName('language', l)))]);
  if (detail.voteAverage) rows.push(['Audience score', `${detail.voteAverage.toFixed(1)} / 10`]);
  if (detail.collections.length) rows.push(['Part of', detail.collections.map((c) => c.name).join(', ')]);

  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>
        About <span className="text-muted">{detail.title}</span>
      </SectionHeading>
      <dl className="grid gap-x-10 gap-y-3 text-sm md:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[8.5rem_1fr] gap-3 border-b border-border pb-3">
            <dt className="text-subtle">{label}</dt>
            <dd className="text-fg/90">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function TitleSkeleton({ modal }: { modal: boolean }) {
  if (modal) {
    return (
      <div aria-busy="true" aria-label="Loading title">
        <Skeleton className="aspect-video w-full rounded-none" />
        <div className="grid gap-4 px-5 py-6 sm:px-10">
          <Skeleton className="h-12 w-64" />
          <div className="flex gap-3">
            <Skeleton className="h-12 w-40" />
            <Skeleton className="size-12 rounded-full" />
          </div>
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
    );
  }
  return (
    <div aria-busy="true" aria-label="Loading title">
      <div className="relative h-[56.25vw] max-h-[88vh] min-h-[240px] md:min-h-[600px]">
        <div className={cn('absolute inset-x-0 bottom-[8%] grid max-w-xl gap-4 max-md:-bottom-24', GUTTER)}>
          <Skeleton className="h-20 w-72" />
          <Skeleton className="h-4 w-60" />
          <div className="flex gap-3">
            <Skeleton className="h-12 w-40" />
            <Skeleton className="size-12 rounded-full" />
            <Skeleton className="size-12 rounded-full" />
          </div>
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
      <div className={cn('mt-32 grid gap-4 md:mt-10', GUTTER)}>
        <Skeleton className="h-6 w-40" />
        <TitleGridSkeleton count={6} />
      </div>
    </div>
  );
}
