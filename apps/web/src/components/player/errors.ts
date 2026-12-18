import { ApiError } from '@vyntrix/api-client';
import type { PlaybackError } from '@vyntrix/app-core';
import { routes, withParams } from '@/lib/routes';
import { HlsPlaybackError } from './hls';

export type ErrorIcon = 'screens' | 'plan' | 'lock' | 'offline' | 'server' | 'stopped' | 'profile' | 'alert';

export type ErrorActionKind = 'retry' | 'link' | 'back';

export interface ErrorAction {
  kind: ErrorActionKind;
  label: string;
  /** `link` actions. */
  href?: string;
  primary?: boolean;
}

/** What the error overlay shows for a playback error. */
export interface ErrorView {
  icon: ErrorIcon;
  title: string;
  message: string;
  /** Stream limit: who is watching right now (when the server says). */
  activeSessions?: Array<{ deviceName: string | null; profileName: string; titleName: string }>;
  actions: ErrorAction[];
  /** Retry by itself with backoff (connection trouble, busy transcoder). */
  autoRetry: boolean;
}

export interface DescribeContext {
  isKidsProfile: boolean;
  /** The label of the "Back" action. */
  backLabel: string;
  /** Where "Back" goes: a link to the same place is not offered twice. */
  backHref?: string;
  /** The player URL (for "choose a profile, then come back"). */
  playerPath: string;
  /** `not_found` for an episode of a show that is still here: offer the show instead. */
  missingEpisode?: { titleName: string; showPath: string };
  online?: boolean;
}

const MEDIA_ERR_NETWORK = 2;

/** A player failure caused by the connection (hls.js network error, the element's network error, offline). */
export function isConnectionFailure(error: PlaybackError, online = isOnline()): boolean {
  if (error.code === 'network') return true;
  if (error.code !== 'player') return false;
  if (!online) return true;
  const cause = error.cause;
  if (cause instanceof HlsPlaybackError) return cause.kind === 'network' && cause.status !== 410;
  return (
    typeof cause === 'object' && cause !== null && (cause as { code?: unknown }).code === MEDIA_ERR_NETWORK
  );
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/** Backoff of the automatic retries: 2 s, 4 s, 8 s, 16 s, then every 30 s. */
export function retryDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 1) return 2000;
  return Math.min(30_000, 2000 * 2 ** (attempt - 1));
}

const retry = (label = 'Try again', primary = true): ErrorAction => ({ kind: 'retry', label, primary });
const link = (label: string, href: string, primary = false): ErrorAction => ({
  kind: 'link',
  label,
  href,
  primary,
});

/**
 * The request named something that does not exist: an unknown title / episode (404), or a malformed id in the
 * address (400 validation error) — nothing a retry can fix.
 */
function isMissing(error: PlaybackError): boolean {
  if (error.code === 'not_found') return true;
  if (error.code !== 'unknown' || !(error.cause instanceof ApiError)) return false;
  return error.cause.status === 404 || error.cause.status === 400;
}

export function describePlaybackError(error: PlaybackError, ctx: DescribeContext): ErrorView {
  const view = describe(error, ctx);
  // "Browse titles" and a Back that goes to the same page: keep one.
  if (!ctx.backHref) return view;
  const duplicate = view.actions.some((a) => a.kind === 'link' && a.href === ctx.backHref);
  return duplicate ? { ...view, actions: view.actions.filter((a) => a.kind !== 'back') } : view;
}

function describe(error: PlaybackError, ctx: DescribeContext): ErrorView {
  const back: ErrorAction = { kind: 'back', label: ctx.backLabel };
  const online = ctx.online ?? isOnline();

  if (isMissing(error)) {
    if (ctx.missingEpisode) {
      const { titleName, showPath } = ctx.missingEpisode;
      return {
        icon: 'alert',
        title: 'This episode isn’t available',
        message: `It may have been removed or replaced.${titleName ? ` The rest of ${titleName} is still here.` : ''}`,
        actions: [link(titleName ? `Watch ${titleName}` : 'Watch the show', showPath, true), back],
        autoRetry: false,
      };
    }
    return {
      icon: 'alert',
      title: 'This title isn’t available',
      message: 'It may have been removed from the library, or it isn’t available on this profile.',
      actions: [link('Browse titles', ctx.isKidsProfile ? routes.kids : routes.browse, true), back],
      autoRetry: false,
    };
  }

  if (isConnectionFailure(error, online)) {
    return {
      icon: 'offline',
      title: online ? 'Can’t reach the server' : 'You’re offline',
      message: online
        ? 'The connection to the server dropped. We’ll keep trying and pick up right where you left off.'
        : 'Check your internet connection. Playback picks up where you left off as soon as you’re back online.',
      actions: [retry('Retry now'), back],
      autoRetry: true,
    };
  }

  switch (error.code) {
    case 'stream_limit_reached': {
      const sessions = error.streamLimit?.activeSessions ?? [];
      const max = error.streamLimit?.maxStreams;
      const allowance =
        max === undefined
          ? 'All the screens your account can use are busy.'
          : `Your account can watch on ${max} screen${max === 1 ? '' : 's'} at a time.`;
      return {
        icon: 'screens',
        title: 'Too many screens are watching',
        message: sessions.length
          ? `${allowance} Stop one of these to continue here:`
          : `${allowance} Stop watching on another device to continue here.`,
        activeSessions: sessions,
        actions: ctx.isKidsProfile
          ? [retry(), back]
          : [retry(), link('Manage devices', routes.accountDevices), back],
        autoRetry: false,
      };
    }
    case 'subscription_required':
      return {
        icon: 'plan',
        title: 'Your access has ended',
        message: ctx.isKidsProfile
          ? 'Ask a grown-up on this account to talk to the server owner. Your place in the story is saved.'
          : 'Your account can’t watch on this server right now. Ask the server owner to give you access again. Your progress is saved.',
        actions: ctx.isKidsProfile
          ? [back]
          : [link('What can I do?', withParams(routes.noAccess, { notice: 'access_required' }), true), back],
        autoRetry: false,
      };
    case 'content_not_in_plan':
      return {
        icon: 'plan',
        title: 'Not included in your access',
        message: 'This title is in a library your account can’t open. Ask the server owner if you’d like to watch it.',
        actions: ctx.isKidsProfile ? [back] : [link('Browse titles', routes.browse, true), back],
        autoRetry: false,
      };
    case 'maturity_restricted':
      return {
        icon: 'lock',
        title: 'Not available on this profile',
        message: ctx.isKidsProfile
          ? 'This one isn’t for this profile. Let’s find something else to watch!'
          : 'This title is rated above this profile’s maturity setting. Switch to another profile to watch it.',
        actions: ctx.isKidsProfile
          ? [link('Find something else', routes.kids, true)]
          : [link('Switch profile', withParams(routes.profiles, { next: ctx.playerPath }), true), back],
        autoRetry: false,
      };
    case 'profile_required':
      return {
        icon: 'profile',
        title: 'Who’s watching?',
        message: 'Choose a profile to start watching.',
        actions: [link('Choose profile', withParams(routes.profiles, { next: ctx.playerPath }), true), back],
        autoRetry: false,
      };
    case 'unsupported_media':
      return {
        icon: 'alert',
        title: 'This video can’t play here',
        message:
          'Its format isn’t supported by this browser and the server couldn’t convert it. Try another browser or device.',
        actions: [retry('Try again', false), back],
        autoRetry: false,
      };
    case 'transcode_limit_reached':
      return {
        icon: 'server',
        title: 'The server is busy',
        message: 'It is preparing other streams right now. We’ll try again in a moment.',
        actions: [retry('Try now'), back],
        autoRetry: true,
      };
    case 'transcode_failed':
      return {
        icon: 'server',
        title: 'We couldn’t prepare this video',
        message: 'The server had trouble converting it for your device. Trying again usually helps.',
        actions: [retry(), back],
        autoRetry: false,
      };
    case 'stream_ended':
      return describeStreamEnded(error, ctx, back);
    case 'player':
      return {
        icon: 'alert',
        title: 'Playback hit a snag',
        message: 'Something went wrong while playing this video. Try again and we’ll pick up where you left off.',
        actions: [retry(), back],
        autoRetry: false,
      };
    default:
      return {
        icon: 'alert',
        title: 'Something went wrong',
        message: error.message || 'Please try again.',
        actions: error.retryable ? [retry(), back] : [back],
        autoRetry: false,
      };
  }
}

function describeStreamEnded(error: PlaybackError, ctx: DescribeContext, back: ErrorAction): ErrorView {
  switch (error.reason) {
    case 'killed_by_admin':
      return {
        icon: 'stopped',
        title: 'Playback was stopped',
        message: 'The server owner stopped this stream. You can resume when you’re ready.',
        actions: [retry('Resume'), back],
        autoRetry: false,
      };
    case 'timeout':
      return {
        icon: 'stopped',
        title: 'Still watching?',
        message: 'We lost touch with this player for a while, so the stream was closed. Resume to pick up where you left off.',
        actions: [retry('Resume'), back],
        autoRetry: false,
      };
    case 'replaced':
      return {
        icon: 'screens',
        title: 'Playing somewhere else',
        message: 'Another video started on this device — in another tab or window. Only one can play at a time here.',
        actions: [retry('Watch here instead'), back],
        autoRetry: false,
      };
    case 'device_revoked':
      return {
        icon: 'lock',
        title: 'This device was signed out',
        message: 'Sign in again to keep watching.',
        actions: [link('Sign in', routes.login, true)],
        autoRetry: false,
      };
    case 'profile_deleted':
      return {
        icon: 'profile',
        title: 'This profile was removed',
        message: 'Choose another profile to keep watching.',
        actions: [link('Choose profile', routes.profiles, true)],
        autoRetry: false,
      };
    default:
      return {
        icon: 'stopped',
        title: 'Playback was stopped',
        message: error.message,
        actions: error.retryable ? [retry('Resume'), back] : [back],
        autoRetry: false,
      };
  }
}
