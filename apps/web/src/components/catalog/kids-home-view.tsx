'use client';

import { useHome, useSession } from '@viaucloudy/app-core';
import type { Billboard } from '@viaucloudy/contracts';
import { Info, Play, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button, ErrorState, FullPageSpinner, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { MyListButton } from './actions';
import { Artwork } from './artwork';
import styles from './catalog.module.css';
import { CatalogRow, GUTTER, RowSkeleton } from './catalog-row';
import { playTargetHref, useFromPath } from './links';

/** Kids palette: navy ink on a bright sky (≥ 10:1), a deep violet behind white labels (≥ 7:1). */
export const KIDS_PAGE_CLASS =
  'bg-[linear-gradient(180deg,#b9e0ff_0%,#d9efff_28%,#eef6ff_55%,#fff3df_100%)] text-[#10183a]';

/**
 * /kids — the Kids profile's home: a bright sky, today's pick as a big friendly card, and the API's kids rows
 * (Continue Watching, My List, Animation / Family / Kids …) as large rounded posters. No hover previews, no
 * account or grown-up entry points. Grown-up profiles are sent to their own home.
 */
export function KidsHomeView() {
  const { isKidsProfile, profile } = useSession();
  const router = useRouter();
  const home = useHome('all', { enabled: isKidsProfile });

  useEffect(() => {
    if (!isKidsProfile) router.replace(routes.browse);
  }, [isKidsProfile, router]);
  if (!isKidsProfile) return <FullPageSpinner />;

  return (
    <div
      className={cn(
        // Covers the layout's bottom padding so the sky reaches the end of the page.
        'relative -mb-[calc(6rem+env(safe-area-inset-bottom))] min-h-dvh overflow-hidden pb-[calc(8rem+env(safe-area-inset-bottom))] lg:-mb-16 lg:pb-24',
        KIDS_PAGE_CLASS,
      )}
    >
      <SkyDecor />
      <div className="relative pt-20 sm:pt-24 lg:pt-28">
        <header className={cn('mb-6 sm:mb-8', GUTTER)}>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl lg:text-5xl">
            Hi{profile?.name && profile.name.toLowerCase() !== 'kids' ? `, ${profile.name}` : ' there'}!
          </h1>
          <p className="mt-1 text-base font-medium text-[#2a3566] sm:text-lg">What shall we watch today?</p>
        </header>

        {home.isPending ? (
          <div aria-busy="true" aria-label="Loading" className="grid gap-10">
            <div className={GUTTER}>
              <Skeleton className="h-72 rounded-[2rem] bg-white/60" />
            </div>
            <RowSkeleton kids />
          </div>
        ) : home.isError ? (
          <div className={cn('rounded-3xl bg-white/80 py-4 mx-4 sm:mx-6 lg:mx-12')}>
            <ErrorState
              error={home.error}
              title="Oops! We couldn’t load your shows"
              onRetry={() => void home.refetch()}
              retrying={home.isRefetching}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-8 sm:gap-10">
            {home.data.billboard && <KidsHero billboard={home.data.billboard} />}
            {home.data.rows.length === 0 && !home.data.billboard ? (
              <div className={GUTTER}>
                <div className="rounded-3xl bg-white/80 p-10 text-center">
                  <Sparkles className="mx-auto size-10 text-[#5b3fd6]" aria-hidden="true" />
                  <h2 className="mt-3 font-display text-2xl font-bold">New shows are on their way</h2>
                  <p className="mt-1 text-[#2a3566]">Ask a grown-up to check back soon.</p>
                </div>
              </div>
            ) : (
              home.data.rows.map((row, i) => <CatalogRow key={row.id} row={row} kids priority={i < 2} />)
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function KidsHero({ billboard }: { billboard: Billboard }) {
  const from = useFromPath();
  const title = { id: billboard.id, title: billboard.title, userState: billboard.userState };
  return (
    <section aria-labelledby="kids-pick" className={GUTTER}>
      <div className="grid overflow-hidden rounded-[2rem] bg-white/75 shadow-[0_24px_60px_-28px_rgb(16_24_58/0.55)] ring-4 ring-white md:grid-cols-[1.35fr_1fr]">
        <Link
          href={routes.title(billboard.id)}
          tabIndex={-1}
          aria-hidden="true"
          className="relative block aspect-video md:aspect-auto md:min-h-80"
        >
          <Artwork
            imageKey={billboard.images.backdrop ?? billboard.images.thumb}
            kind="backdrop"
            sizes="(min-width: 768px) 60vw, 100vw"
            priority
            fallbackText={billboard.title}
            className="absolute inset-0 size-full"
          />
          {billboard.images.logo && (
            <>
              <span className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
              <Artwork
                imageKey={billboard.images.logo}
                kind="logo"
                fit="contain"
                sizes="30vw"
                className="absolute bottom-5 left-5 h-1/4 w-1/2"
              />
            </>
          )}
        </Link>
        <div className="flex flex-col justify-center gap-4 p-6 sm:p-8">
          <p className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#ffd166] px-3 py-1 text-xs font-extrabold tracking-wide text-[#10183a] uppercase">
            <Sparkles className="size-3.5" aria-hidden="true" />
            Today’s pick
          </p>
          <h2 id="kids-pick" className="font-display text-3xl leading-tight font-extrabold sm:text-4xl">
            {billboard.title}
          </h2>
          {(billboard.overview ?? billboard.tagline) && (
            <p className="line-clamp-3 text-base leading-relaxed text-[#2a3566]">
              {billboard.overview ?? billboard.tagline}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <Button
              asChild
              size="xl"
              className="rounded-full bg-[#4a2fd0] text-white shadow-[0_12px_24px_-10px_rgb(74_47_208/0.8)] hover:bg-[#3f27b8] active:bg-[#36219e] max-sm:h-12 max-sm:px-6 max-sm:text-base"
            >
              <Link
                href={playTargetHref(billboard.playTarget, from)}
                aria-label={`${billboard.playTarget.label}: ${billboard.title}`}
              >
                <Play className="fill-current" aria-hidden="true" />
                {/^resume/i.test(billboard.playTarget.label) ? 'Keep watching' : 'Play'}
              </Link>
            </Button>
            <Button
              asChild
              size="xl"
              variant="outline"
              className="rounded-full border-[#10183a]/25 bg-white text-[#10183a] hover:border-[#10183a]/50 hover:bg-white max-sm:h-12 max-sm:px-6 max-sm:text-base"
            >
              <Link href={routes.title(billboard.id)}>
                <Info aria-hidden="true" />
                More
              </Link>
            </Button>
            <MyListButton
              title={title}
              size="lg"
              className="border-[#10183a]/25 bg-white text-[#10183a] hover:border-[#10183a]/50 hover:bg-white"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Soft clouds and a sun behind the kids rows (decorative). */
function SkyDecor() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute -top-24 right-[8%] size-72 rounded-full bg-[radial-gradient(circle,#fff6c9_0%,#ffe08a_45%,transparent_70%)] opacity-80" />
      <svg
        className={cn('absolute top-28 -left-10 w-[42rem] max-w-none opacity-70', styles.cloudDrift)}
        viewBox="0 0 600 160"
      >
        <g fill="#fff">
          <ellipse cx="120" cy="100" rx="110" ry="46" />
          <ellipse cx="210" cy="72" rx="80" ry="58" />
          <ellipse cx="300" cy="104" rx="120" ry="42" />
          <ellipse cx="480" cy="60" rx="70" ry="30" opacity="0.7" />
        </g>
      </svg>
      <svg
        className={cn('absolute top-[46rem] -right-24 w-[38rem] max-w-none opacity-60', styles.cloudDrift)}
        viewBox="0 0 600 160"
      >
        <g fill="#fff">
          <ellipse cx="160" cy="96" rx="120" ry="44" />
          <ellipse cx="260" cy="70" rx="86" ry="56" />
          <ellipse cx="370" cy="100" rx="120" ry="40" />
        </g>
      </svg>
    </div>
  );
}
