'use client';

import { useSession } from '@viaucloudy/app-core';
import type { Billboard as BillboardData } from '@viaucloudy/contracts';
import { Info, Play } from 'lucide-react';
import Link from 'next/link';
import { useId } from 'react';
import { Button, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { MyListButton } from './actions';
import { Artwork } from './artwork';
import styles from './catalog.module.css';
import { GUTTER } from './catalog-row';
import { playTargetHref, useFromPath } from './links';
import { CardBadge, DotList, lengthLabel, MaturityBadge } from './title-meta';
import { usePrefersReducedMotion } from './use-media';

/**
 * Home page hero: the API's billboard title on its backdrop (slow drift unless the profile turned motion
 * previews off or the system asks for reduced motion), logo, maturity, synopsis, Play / Resume and More info.
 * Phones get a poster card instead of a cropped backdrop.
 */
export function Billboard({
  billboard,
  belowPageHeader = false,
}: {
  billboard: BillboardData;
  /** Phones: a page title and genre menu sit over the top of the hero (Shows / Movies), leave room for it. */
  belowPageHeader?: boolean;
}) {
  const headingId = useId();
  const { profile } = useSession();
  const reduced = usePrefersReducedMotion();
  const motion = (profile?.autoplayPreviews ?? true) && !reduced;
  const from = useFromPath();
  const play = playTargetHref(billboard.playTarget, from);
  const resume = billboard.playTarget.label.toLowerCase().startsWith('resume');
  const meta = [
    <MaturityBadge key="m" level={billboard.maturityLevel} rating={billboard.contentRating} />,
    billboard.year,
    lengthLabel(billboard),
  ];
  const title = { id: billboard.id, title: billboard.title, userState: billboard.userState };

  return (
    <section aria-labelledby={headingId} className="relative">
      {/* Tablet and up: full-bleed backdrop. */}
      <div className="relative hidden h-[56.25vw] max-h-[92vh] min-h-[500px] w-full overflow-hidden md:block">
        <div className={cn('absolute inset-0', motion && styles.kenBurns)}>
          <Artwork
            imageKey={billboard.images.backdrop ?? billboard.images.thumb}
            kind="backdrop"
            sizes="100vw"
            priority
            className="size-full"
          />
        </div>
        <div className="absolute inset-0 bg-[var(--vc-gradient-hero-side)]" />
        <div className="absolute inset-x-0 bottom-0 h-2/5 bg-hero-fade" />
        <div className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/50 to-transparent" />
        <div className={cn('absolute inset-x-0 bottom-[22%] lg:bottom-[26%]', GUTTER)}>
          <div className={cn('flex max-w-[min(38rem,46vw)] flex-col items-start gap-4', styles.riseIn)}>
            {billboard.badge && <CardBadge className="text-[0.6875rem]">{billboard.badge}</CardBadge>}
            <h2 id={headingId} className="w-full">
              {billboard.images.logo ? (
                <Artwork
                  imageKey={billboard.images.logo}
                  kind="logo"
                  fit="contain"
                  sizes="40vw"
                  alt={billboard.title}
                  priority
                  className="h-[clamp(4.5rem,11vw,10rem)] w-full max-w-[34rem] drop-shadow-[0_4px_24px_rgb(0_0_0/0.5)]"
                  fallback={
                    <span className="font-display text-4xl font-extrabold tracking-tight text-white drop-shadow-lg lg:text-6xl">
                      {billboard.title}
                    </span>
                  }
                />
              ) : (
                <span className="font-display text-4xl font-extrabold tracking-tight text-white drop-shadow-lg lg:text-6xl">
                  {billboard.title}
                </span>
              )}
            </h2>
            <DotList items={meta} className="text-sm font-medium text-fg/90" />
            {(billboard.overview ?? billboard.tagline) && (
              <p className="line-clamp-3 text-base leading-relaxed text-fg/90 drop-shadow lg:text-lg">
                {billboard.overview ?? billboard.tagline}
              </p>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <Button
                asChild
                size="lg"
                className="bg-white text-bg shadow-none hover:bg-white/85 active:bg-white/75"
              >
                <Link href={play}>
                  <Play className="fill-current" aria-hidden="true" />
                  {billboard.playTarget.label}
                </Link>
              </Button>
              <Button asChild size="lg" variant="secondary" className="bg-white/20 hover:bg-white/28">
                <Link href={routes.title(billboard.id)} aria-label={`More info about ${billboard.title}`}>
                  <Info aria-hidden="true" />
                  More info
                </Link>
              </Button>
              <MyListButton title={title} size="lg" />
            </div>
          </div>
        </div>
      </div>

      {/* Phones: a poster card with the same actions below it (the poster art carries the title). */}
      <div
        className={cn('relative overflow-hidden px-4 pb-6 md:hidden', belowPageHeader ? 'pt-36' : 'pt-20')}
      >
        <h2 className="sr-only">{billboard.title}</h2>
        <div className="absolute inset-0 -z-0 scale-125 opacity-60 blur-3xl" aria-hidden="true">
          <Artwork imageKey={billboard.images.poster} kind="poster" sizes="50vw" className="size-full" />
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-bg/30 via-bg/40 to-bg" aria-hidden="true" />
        <div className="relative mx-auto w-full max-w-[20rem] overflow-hidden rounded-xl bg-surface-elevated/90 shadow-[0_20px_50px_-15px_rgb(0_0_0/0.9)] ring-1 ring-white/15 backdrop-blur">
          <Link href={routes.title(billboard.id)} tabIndex={-1} aria-hidden="true" className="block">
            <Artwork
              imageKey={billboard.images.poster}
              kind="poster"
              sizes="20rem"
              priority
              fallbackText={billboard.title}
              className="aspect-[2/3] w-full"
            />
          </Link>
          <div className="flex flex-col items-center gap-3 px-3 pt-3 pb-3 text-center">
            <DotList items={billboard.genres.slice(0, 3)} className="justify-center text-xs text-fg/90" />
            <div className="grid w-full grid-cols-2 gap-2">
              <Button asChild className="bg-white text-bg shadow-none hover:bg-white/85">
                <Link href={play} aria-label={`${billboard.playTarget.label}: ${billboard.title}`}>
                  <Play className="fill-current" aria-hidden="true" />
                  {resume ? 'Resume' : 'Play'}
                </Link>
              </Button>
              <MyListButton title={title} variant="button" className="w-full" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function BillboardSkeleton({ belowPageHeader = false }: { belowPageHeader?: boolean }) {
  return (
    <div aria-hidden="true">
      <div className="relative hidden h-[56.25vw] max-h-[92vh] min-h-[500px] md:block">
        <div className={cn('absolute inset-x-0 bottom-[26%] grid max-w-xl gap-4', GUTTER)}>
          <Skeleton className="h-24 w-80" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-16 w-full" />
          <div className="flex gap-3">
            <Skeleton className="h-12 w-36" />
            <Skeleton className="h-12 w-36" />
          </div>
        </div>
      </div>
      <div className={cn('px-4 pb-6 md:hidden', belowPageHeader ? 'pt-36' : 'pt-20')}>
        <Skeleton className="mx-auto aspect-[2/3] w-full max-w-[20rem] rounded-xl" />
      </div>
    </div>
  );
}
