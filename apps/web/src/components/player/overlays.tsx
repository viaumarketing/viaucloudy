'use client';

import type { NextEpisode } from '@viaucloudy/contracts';
import type { UpNext } from '@viaucloudy/app-core';
import { DEFAULT_AUTOPLAY_COUNTDOWN_MS } from '@viaucloudy/app-core';
import {
  CircleAlert,
  CloudOff,
  Lock,
  MonitorSmartphone,
  OctagonX,
  Play,
  RotateCcw,
  Server,
  SkipForward,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { Artwork } from '@/components/catalog/artwork';
import { Button, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countdownElapsed, countdownSeconds } from './countdown';
import type { ErrorIcon, ErrorView } from './errors';
import styles from './player.module.css';

// ---- up next --------------------------------------------------------------------------------------------------

export interface UpNextCardProps {
  upNext: UpNext;
  onPlay: () => void;
  onDismiss: () => void;
  totalMs?: number;
  className?: string;
}

/** The credits are rolling: the next episode, counting down to autoplay (or a plain button when autoplay is off). */
export function UpNextCard({
  upNext,
  onPlay,
  onDismiss,
  totalMs = DEFAULT_AUTOPLAY_COUNTDOWN_MS,
  className,
}: UpNextCardProps) {
  const { episode } = upNext;
  const seconds = countdownSeconds(upNext.countdownMs);
  const elapsed = countdownElapsed(upNext.countdownMs, totalMs);
  const counting = seconds !== null;
  return (
    <section
      aria-label="Up next"
      className={cn(
        'pointer-events-auto w-[min(23rem,calc(100vw-2rem))] animate-pop-in overflow-hidden rounded-xl border border-white/10 bg-surface/92 shadow-popover backdrop-blur-xl',
        // Phones in landscape (short screens): a narrow card without the still, clear of the play / seek buttons in
        // the middle. Tailwind only sees literal class names, so the variant is spelled out each time.
        '[@media(max-height:30rem)]:w-60',
        className,
      )}
    >
      {counting && (
        <div aria-hidden="true" className="h-1 w-full bg-white/10">
          <div
            className="h-full bg-primary transition-[width] duration-300 ease-linear"
            style={{ width: `${Math.round(elapsed * 100)}%` }}
          />
        </div>
      )}
      <div className="flex gap-3 p-3">
        <span className="relative block aspect-video w-28 shrink-0 overflow-hidden rounded-md bg-bg-alt [@media(max-height:30rem)]:hidden">
          <Artwork imageKey={episode.still} kind="still" sizes="7rem" fallbackText={episode.label} className="size-full" />
        </span>
        <div className="grid min-w-0 content-center gap-0.5">
          <p className="text-xs font-semibold tracking-wide text-muted uppercase">
            {counting ? (
              <>
                Next episode in <span className="text-fg tabular-nums">{seconds}</span>
              </>
            ) : (
              'Next episode'
            )}
          </p>
          <p className="line-clamp-2 text-sm font-semibold text-fg">
            {episode.label} · {episode.name}
          </p>
        </div>
      </div>
      <div className="flex gap-2 px-3 pb-3">
        <Button size="sm" onClick={onPlay} leftIcon={<Play className="fill-current" aria-hidden="true" />} className="flex-1">
          {counting ? 'Play now' : 'Play next episode'}
        </Button>
        <Button size="sm" variant="secondary" onClick={onDismiss} aria-label="Watch credits">
          <span className="[@media(max-height:30rem)]:hidden">Watch credits</span>
          <X className="hidden size-4 [@media(max-height:30rem)]:block" aria-hidden="true" />
        </Button>
      </div>
      <p role="status" className="sr-only">
        {counting
          ? `Next episode, ${episode.label}, ${episode.name}, starts automatically.`
          : `Next episode available: ${episode.label}, ${episode.name}.`}
      </p>
    </section>
  );
}

// ---- floating pills (skip intro / credits, start over) --------------------------------------------------------

export function PillButton({
  children,
  icon,
  onClick,
  className,
  label,
}: {
  children: ReactNode;
  icon?: ReactNode;
  onClick: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'focus-ring pointer-events-auto inline-flex animate-pop-in items-center gap-2 rounded-lg border border-white/25 bg-black/60 px-4 py-2.5 text-sm font-semibold text-white shadow-popover backdrop-blur-md transition-colors hover:border-white/50 hover:bg-black/75 sm:px-5 sm:py-3 sm:text-base [&_svg]:size-4 sm:[&_svg]:size-5',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function StartOverChip({
  resumedAt,
  onStartOver,
  onDismiss,
}: {
  resumedAt: string;
  onStartOver: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="pointer-events-auto flex animate-pop-in items-center gap-1 rounded-lg border border-white/15 bg-black/65 py-1 pr-1 pl-3 text-sm text-white shadow-popover backdrop-blur-md">
      <span className="text-muted">
        Resumed at <span className="font-semibold text-fg tabular-nums">{resumedAt}</span>
      </span>
      <button
        type="button"
        onClick={onStartOver}
        className="focus-ring ml-1 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-semibold text-white transition-colors hover:bg-white/12"
      >
        <RotateCcw className="size-4" aria-hidden="true" />
        Start over
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="focus-ring inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-white/12 hover:text-white"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

// ---- subtitles ------------------------------------------------------------------------------------------------

/** Captions drawn by the page: large, high-contrast boxes, raised above the controls while they show. */
export function SubtitleOverlay({ lines, lifted }: { lines: string[]; lifted: boolean }) {
  if (lines.length === 0) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="subtitles"
      className={cn(
        'pointer-events-none absolute inset-x-0 z-10 flex flex-col items-center gap-1 px-[6%] text-center transition-[bottom] duration-300 ease-brand',
        lifted ? 'bottom-36 sm:bottom-40 [@media(max-height:30rem)]:bottom-26!' : 'bottom-[7%]',
      )}
    >
      {lines.map((line, i) => (
        <span
          key={`${i}-${line}`}
          className="rounded-md bg-black/78 px-[0.45em] py-[0.1em] font-sans text-[clamp(1.05rem,2.7vw,2.5rem)] leading-snug font-semibold text-white [text-shadow:0_1px_2px_rgb(0_0_0_/_0.9)] [box-decoration-break:clone]"
        >
          {line}
        </span>
      ))}
    </div>
  );
}

// ---- on-screen feedback -----------------------------------------------------------------------------------------

export interface OsdMessage {
  id: number;
  icon: ReactNode;
  text?: string;
  /** `left` / `right`: double-tap seeks show next to the finger. */
  side?: 'left' | 'center' | 'right';
}

export function Osd({ message }: { message: OsdMessage | null }) {
  if (!message) return null;
  return (
    <div
      key={message.id}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-y-0 z-20 flex items-center justify-center',
        message.side === 'left' ? 'left-0 w-1/3' : message.side === 'right' ? 'right-0 w-1/3' : 'inset-x-0',
      )}
    >
      <div
        className={cn(
          styles.osd,
          'flex flex-col items-center gap-1 rounded-2xl bg-black/55 px-5 py-4 text-white backdrop-blur-sm [&_svg]:size-8',
        )}
      >
        {message.icon}
        {message.text && <span className="text-sm font-semibold tabular-nums">{message.text}</span>}
      </div>
    </div>
  );
}

// ---- loading ----------------------------------------------------------------------------------------------------

export function LoadingCurtain({
  backdrop,
  title,
  subtitle,
  showArt,
}: {
  backdrop: string | null | undefined;
  title: string | null | undefined;
  subtitle?: string | null;
  showArt: boolean;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
      {showArt && backdrop && (
        <>
          <Artwork imageKey={backdrop} kind="backdrop" sizes="100vw" priority className="absolute inset-0 size-full opacity-35" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(0_0_0_/_0.35)_0%,rgb(0_0_0_/_0.85)_75%)]" />
        </>
      )}
      <div className="relative grid justify-items-center gap-4 px-6 text-center">
        <Spinner size="xl" label="Loading video" className="text-white" />
        {showArt && title && (
          <div className="grid gap-1">
            <p className="font-display text-xl font-bold text-white sm:text-2xl">{title}</p>
            {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- errors -----------------------------------------------------------------------------------------------------

const ERROR_ICONS: Record<ErrorIcon, ReactNode> = {
  screens: <MonitorSmartphone aria-hidden="true" />,
  plan: <Sparkles aria-hidden="true" />,
  lock: <Lock aria-hidden="true" />,
  offline: <CloudOff aria-hidden="true" />,
  server: <Server aria-hidden="true" />,
  stopped: <OctagonX aria-hidden="true" />,
  profile: <UserRound aria-hidden="true" />,
  alert: <CircleAlert aria-hidden="true" />,
};

export interface ErrorOverlayProps {
  view: ErrorView;
  onRetry: () => void;
  onBack: () => void;
  retrying?: boolean;
  /** Auto-retry countdown (seconds), when one is scheduled. */
  retryInSeconds?: number | null;
}

export function ErrorOverlay({ view, onRetry, onBack, retrying, retryInSeconds }: ErrorOverlayProps) {
  // The overlay replaces the picture: its main action takes the focus — a button or a link (React's `autoFocus`
  // only focuses form controls) — also when another action replaces it, unless the viewer is already on one.
  const root = useRef<HTMLDivElement>(null);
  const primary = view.actions.find((a) => a.primary)?.label ?? null;
  useEffect(() => {
    const el = root.current;
    if (!el || el.contains(document.activeElement)) return;
    el.querySelector<HTMLElement>('[data-primary-action]')?.focus();
  }, [view.title, primary]);
  return (
    <div
      ref={root}
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="player-error-title"
      aria-describedby="player-error-message"
      className="absolute inset-0 z-40 grid place-items-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="grid w-full max-w-xl animate-pop-in justify-items-center gap-5 text-center">
        <span className="flex size-16 items-center justify-center rounded-full bg-white/8 text-primary-hover ring-1 ring-white/10 [&_svg]:size-8">
          {ERROR_ICONS[view.icon]}
        </span>
        <div className="grid gap-2">
          <h2 id="player-error-title" className="font-display text-2xl font-bold text-white sm:text-3xl">
            {view.title}
          </h2>
          <p id="player-error-message" className="text-base text-muted">
            {view.message}
          </p>
        </div>
        {view.activeSessions && view.activeSessions.length > 0 && (
          <ul className="grid w-full gap-2 text-left" aria-label="Watching now">
            {view.activeSessions.map((s, i) => (
              <li
                key={`${s.deviceName}-${s.profileName}-${i}`}
                className="flex items-center gap-3 rounded-lg border border-white/10 bg-white/5 px-4 py-3"
              >
                <MonitorSmartphone className="size-5 shrink-0 text-muted" aria-hidden="true" />
                <span className="grid min-w-0">
                  <span className="truncate text-sm font-semibold text-fg">{s.deviceName ?? 'Unknown device'}</span>
                  <span className="truncate text-xs text-muted">
                    {s.profileName} · watching {s.titleName}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {view.autoRetry && (
          <p className="flex items-center gap-2 text-sm text-muted" role="status">
            <Spinner size="sm" label={null} />
            {retrying
              ? 'Reconnecting…'
              : retryInSeconds != null
                ? `Trying again in ${retryInSeconds} s`
                : 'Waiting for the connection…'}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-3">
          {view.actions.map((action) =>
            action.kind === 'link' && action.href ? (
              <Button key={action.label} asChild variant={action.primary ? 'primary' : 'secondary'} size="lg">
                <Link href={action.href} data-primary-action={action.primary || undefined}>
                  {action.label}
                </Link>
              </Button>
            ) : (
              <Button
                key={action.label}
                variant={action.primary ? 'primary' : 'secondary'}
                size="lg"
                loading={action.kind === 'retry' && retrying}
                onClick={action.kind === 'retry' ? onRetry : onBack}
                data-primary-action={action.primary || undefined}
              >
                {action.label}
              </Button>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

// ---- end of video -----------------------------------------------------------------------------------------------

export function EndScreen({
  title,
  nextEpisode,
  backdrop,
  onPlayNext,
  onReplay,
  onBack,
  backLabel,
}: {
  title: string;
  nextEpisode: NextEpisode | null;
  backdrop: string | null | undefined;
  onPlayNext: () => void;
  onReplay: () => void;
  onBack: () => void;
  backLabel: string;
}) {
  return (
    // Opaque: the last frame (and its captions) must not show through the end screen.
    <div className="absolute inset-0 z-30 grid place-items-center overflow-y-auto bg-black p-4">
      {backdrop && (
        <Artwork imageKey={backdrop} kind="backdrop" sizes="100vw" className="absolute inset-0 size-full opacity-30" />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(0_0_0_/_0.55)_0%,rgb(0_0_0_/_0.9)_100%)]" />
      {nextEpisode ? (
        <section aria-labelledby="end-next-title" className="relative grid w-full max-w-xl animate-pop-in gap-5">
          <p className="text-sm font-semibold tracking-wide text-muted uppercase">Up next</p>
          <span className="relative block aspect-video w-full overflow-hidden rounded-xl bg-bg-alt shadow-card [@media(max-height:30rem)]:hidden">
            <Artwork imageKey={nextEpisode.still} kind="still" sizes="(min-width: 640px) 36rem, 100vw" fallbackText={nextEpisode.label} className="size-full" />
          </span>
          <div className="grid gap-1">
            <h2 id="end-next-title" className="font-display text-2xl font-bold text-white">
              {nextEpisode.label} · {nextEpisode.name}
            </h2>
            <p className="text-sm text-muted">{title}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={onPlayNext} autoFocus leftIcon={<SkipForward aria-hidden="true" />}>
              Play next episode
            </Button>
            <Button size="lg" variant="secondary" onClick={onBack}>
              {backLabel}
            </Button>
          </div>
        </section>
      ) : (
        <section aria-labelledby="end-title" className="relative grid max-w-lg animate-pop-in justify-items-center gap-5 text-center">
          <p className="text-sm font-semibold tracking-wide text-muted uppercase">You finished</p>
          <h2 id="end-title" className="font-display text-3xl font-bold text-white sm:text-4xl">
            {title}
          </h2>
          <div className="flex flex-wrap justify-center gap-3">
            <Button size="lg" onClick={onReplay} autoFocus leftIcon={<RotateCcw aria-hidden="true" />}>
              Watch again
            </Button>
            <Button size="lg" variant="secondary" onClick={onBack}>
              {backLabel}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
