'use client';

import {
  formatPlaybackTime,
  formatRemainingTime,
  usePlayback,
  useSession,
  useTitle,
  type PlayRequest,
} from '@viaucloudy/app-core';
import { detectWebCapabilities, documentVisibility } from '@viaucloudy/app-core/web';
import type { Episode } from '@viaucloudy/contracts';
import {
  ArrowLeft,
  Captions,
  CaptionsOff,
  CloudOff,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { isMissingResource } from '@/components/catalog/links';
import { useDocumentTitle } from '@/components/catalog/use-document-title';
import { Spinner, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes, safeNext, withParams } from '@/lib/routes';
import { ControlButton, VolumeControl } from './controls';
import { creditsMode } from './countdown';
import { describePlaybackError, retryDelayMs, type ErrorView } from './errors';
import { EpisodesPanel } from './episodes-panel';
import { usePlayerKeyboard, type PlayerKeyAction } from './keyboard';
import { qualityOptions, QualityMenu, SettingsMenu, SpeedMenu, TracksMenu, type QualityChoice } from './menus';
import {
  EndScreen,
  ErrorOverlay,
  LoadingCurtain,
  Osd,
  PillButton,
  StartOverChip,
  SubtitleOverlay,
  UpNextCard,
  type OsdMessage,
} from './overlays';
import styles from './player.module.css';
import { SeekBar, type SeekBarMarker } from './seek-bar';
import {
  canFullscreen,
  canPictureInPicture,
  togglePictureInPicture,
  useFullscreen,
  useMediaElementState,
  useOnline,
} from './use-media-element';
import { useWebPlayer } from './use-web-player';

/** Controls hide after this long without pointer / keyboard activity while playing. */
export const CONTROLS_HIDE_MS = 3200;
/** Two taps within this time are a double tap (seek on the left / right third). */
const DOUBLE_TAP_MS = 300;
const START_OVER_CHIP_MS = 12_000;
const VOLUME_KEY = 'viaucloudy.player.volume';

const detectCapabilities = () => detectWebCapabilities();

/** `?t=` in whole seconds: 0 = start over, a positive number = start there, anything else = resume. */
export function parseStartSeconds(value: string | null): number | null {
  if (value === null || value.trim() === '' || !/^\d+$/.test(value.trim())) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

const PLAYER_ROOT = routes.watch('').replace(/\/+$/, '');

/**
 * `?from=`: a same-site path to go back to (see `safeNext`), never a player page — "Back" must leave the player,
 * not start another video.
 */
export function backTarget(value: string | null): string | null {
  const path = safeNext(value);
  if (!path) return null;
  const pathname = path.split(/[?#]/, 1)[0]!.replace(/\/+$/, '').toLowerCase();
  return pathname === PLAYER_ROOT || pathname.startsWith(`${PLAYER_ROOT}/`) ? null : path;
}

/** The start request for the URL contract `/watch/{titleId}?episode=&t=`. */
export function requestFromUrl(titleId: string, episodeId: string | null, t: string | null): PlayRequest {
  const seconds = parseStartSeconds(t);
  return {
    titleId,
    ...(episodeId ? { episodeId } : {}),
    ...(seconds === 0 ? { fromBeginning: true } : seconds !== null ? { startPositionMs: seconds * 1000 } : {}),
  };
}

function readSavedVolume(): { volume: number; muted: boolean } | null {
  try {
    const raw = window.localStorage.getItem(VOLUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { volume?: unknown; muted?: unknown };
    if (typeof parsed.volume !== 'number' || !(parsed.volume >= 0 && parsed.volume <= 1)) return null;
    return { volume: parsed.volume, muted: parsed.muted === true };
  } catch {
    return null;
  }
}

function saveVolume(volume: number, muted: boolean) {
  try {
    window.localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume, muted }));
  } catch {
    // Storage unavailable (private mode): the volume just isn't remembered.
  }
}

export function PlayerScreen({ titleId }: { titleId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const episodeParam = params.get('episode');
  const from = backTarget(params.get('from'));
  const { me, profile, isKidsProfile } = useSession();
  const detailQuery = useTitle(titleId);
  const detail = detailQuery.data;
  const toast = useToast();

  // ---- player + controller ---------------------------------------------------------------------------------

  const confirmStreamError = useRef<() => unknown>(() => undefined);
  const player = useWebPlayer({ confirmStreamError: () => confirmStreamError.current() });
  const adapter = player.adapter;
  const video = adapter?.video ?? null;

  const replaceEpisodeInUrl = useCallback(
    (episodeId: string | null) => {
      window.history.replaceState(null, '', withParams(routes.watch(titleId), { episode: episodeId, from }));
    },
    [titleId, from],
  );

  const { state, controller } = usePlayback({
    adapter,
    capabilities: detectCapabilities,
    visibility: documentVisibility,
    onEpisodeChange: (episode) => replaceEpisodeInUrl(episode.episodeId),
  });
  confirmStreamError.current = () => controller.sendHeartbeat();
  const { info, status } = state;

  // `?t` as the page was opened. It applies to the first start only, and is taken out of the address right away, so
  // a reload resumes from the saved progress instead of jumping back to it. Kept here rather than re-read from the
  // address: a start that is cancelled and made again (e.g. React's development double effects) still needs it.
  const opening = useRef<{ episode: string | null; t: string | null } | null>(null);
  if (opening.current === null && typeof window !== 'undefined') {
    const query = new URLSearchParams(window.location.search);
    opening.current = { episode: query.get('episode'), t: query.get('t') };
  }
  const openingStarted = useRef(false);
  useEffect(() => {
    if (info) openingStarted.current = true;
  }, [info]);

  // Start (or switch to) what the URL names.
  useEffect(() => {
    const snapshot = controller.getSnapshot();
    const active = snapshot.status !== 'idle' && snapshot.status !== 'error' && snapshot.status !== 'ended';
    if (active && snapshot.request?.titleId === titleId) {
      const playingEpisode = snapshot.info?.episode?.id ?? snapshot.request.episodeId ?? null;
      if (!episodeParam || episodeParam === playingEpisode) return;
    }
    const first = opening.current;
    const t = !openingStarted.current && first && first.episode === episodeParam ? first.t : null;
    if (new URLSearchParams(window.location.search).has('t')) replaceEpisodeInUrl(episodeParam);
    void controller.start(requestFromUrl(titleId, episodeParam, t));
  }, [controller, titleId, episodeParam, replaceEpisodeInUrl]);

  // Tab closed / reloaded / put in the back-forward cache: the final stop must still reach the server.
  useEffect(() => {
    let resume: PlayRequest | null = null;
    const onPageHide = () => {
      const snapshot = controller.getSnapshot();
      if (!snapshot.request || snapshot.status === 'idle' || snapshot.status === 'error' || snapshot.status === 'ended')
        return;
      resume = {
        titleId: snapshot.request.titleId,
        episodeId: snapshot.info?.episode?.id ?? snapshot.request.episodeId ?? null,
        startPositionMs: snapshot.positionMs,
        maxQuality: snapshot.request.maxQuality,
      };
      void controller.stop({ keepalive: true });
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !resume) return;
      const request = resume;
      resume = null;
      void controller.start(request);
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [controller]);

  // ---- element state: volume, rate, captions, fullscreen, PiP ---------------------------------------------

  const media = useMediaElementState(video);
  const online = useOnline();
  // Back online: a heartbeat right away saves the position and tells whether the server kept the session.
  useEffect(() => {
    if (online) void controller.sendHeartbeat();
  }, [online, controller]);
  const fullscreen = useFullscreen(video);
  const [cues, setCues] = useState<string[]>([]);
  useEffect(() => adapter?.subscribeCues(setCues), [adapter]);
  const [networkTrouble, setNetworkTrouble] = useState(false);
  useEffect(() => adapter?.subscribeNetworkTrouble(setNetworkTrouble), [adapter]);

  const [supports, setSupports] = useState({ fullscreen: false, pip: false });
  useEffect(() => {
    if (!video) return;
    setSupports({ fullscreen: canFullscreen(video), pip: canPictureInPicture(video) });
    const saved = readSavedVolume();
    if (saved) {
      video.volume = saved.volume;
      video.muted = saved.muted;
    }
    // iPhone: the native fullscreen player draws the captions itself.
    const nativeOn = () => adapter?.setNativeCueRendering(true);
    const nativeOff = () => adapter?.setNativeCueRendering(false);
    video.addEventListener('webkitbeginfullscreen', nativeOn);
    video.addEventListener('webkitendfullscreen', nativeOff);
    return () => {
      video.removeEventListener('webkitbeginfullscreen', nativeOn);
      video.removeEventListener('webkitendfullscreen', nativeOff);
    };
  }, [video, adapter]);

  // The speed survives stream reloads (a new source resets the element to its default rate).
  const rate = useRef(1);
  useEffect(() => {
    if (!video) return;
    const apply = () => {
      video.defaultPlaybackRate = rate.current;
      if (video.playbackRate !== rate.current) video.playbackRate = rate.current;
    };
    video.addEventListener('loadedmetadata', apply);
    return () => video.removeEventListener('loadedmetadata', apply);
  }, [video]);

  const setRate = (value: number) => {
    rate.current = value;
    if (!video) return;
    video.defaultPlaybackRate = value;
    video.playbackRate = value;
  };

  const setVolume = (value: number) => {
    if (!video) return;
    const volume = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    video.volume = volume;
    video.muted = volume === 0;
    saveVolume(volume, video.muted);
  };
  const toggleMute = () => {
    if (!video) return;
    const muted = !(video.muted || video.volume === 0);
    if (!muted && video.volume === 0) video.volume = 0.5;
    video.muted = muted;
    saveVolume(video.volume, muted);
  };

  // ---- controls visibility ---------------------------------------------------------------------------------

  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  /**
   * The controls stay while the mouse rests on them or one has keyboard focus. Checked against the DOM when the
   * timer fires (menus are portalled elsewhere and pinned while open, so React's bubbling focus / pointer events
   * would misreport them).
   */
  const controlsInUse = useCallback(() => {
    const inside = (node: Node | null) =>
      !!node && (!!headerRef.current?.contains(node) || !!footerRef.current?.contains(node));
    const focused = document.activeElement;
    if (focused && inside(focused) && focused.matches(':focus-visible')) return true;
    const mouse = lastMouse.current;
    return !!mouse && inside(document.elementFromPoint?.(mouse.x, mouse.y) ?? null);
  }, []);
  const wake = useCallback(() => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    const arm = () => {
      idleTimer.current = setTimeout(() => {
        if (controlsInUse()) arm();
        else setIdle(true);
      }, CONTROLS_HIDE_MS);
    };
    arm();
  }, [controlsInUse]);
  const hideNow = useCallback(() => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    setIdle(true);
  }, []);
  useEffect(() => {
    wake();
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, [wake]);

  const [openMenus, setOpenMenus] = useState<ReadonlySet<string>>(new Set());
  const menuOpenChange = useCallback(
    (name: string) => (open: boolean) =>
      setOpenMenus((current) => {
        const next = new Set(current);
        if (open) next.add(name);
        else next.delete(name);
        return next;
      }),
    [],
  );
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const episodesButton = useRef<HTMLButtonElement>(null);
  const episodesOpenedByKeyboard = useRef(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);

  const playingNow = status === 'playing' || status === 'buffering';
  const pinned = !playingNow || openMenus.size > 0 || episodesOpen || scrubMs !== null;
  const controlsVisible = !idle || pinned;

  // Tabbing into the controls shows them.
  const controlsFocusProps = { onFocus: () => wake() };

  // ---- feedback --------------------------------------------------------------------------------------------

  const [osd, setOsd] = useState<OsdMessage | null>(null);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const flash = useCallback((icon: ReactNode, text?: string, side?: OsdMessage['side']) => {
    setOsd({ id: Date.now() + Math.random(), icon, text, side });
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(null), 800);
  }, []);
  useEffect(
    () => () => {
      if (osdTimer.current) clearTimeout(osdTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (state.switchError) toast.error('Couldn’t switch', state.switchError.message);
  }, [state.switchError, toast]);

  useEffect(() => {
    if (state.autoQuality)
      toast.info(
        `Lowered to ${state.autoQuality.to} to stop buffering`,
        'Your connection couldn’t keep up. Pick another quality in the player at any time.',
      );
  }, [state.autoQuality, toast]);

  // ---- labels & navigation ---------------------------------------------------------------------------------

  const titleName = info?.title.title ?? detail?.title ?? '';
  const episodeLabel = info?.episode ? `${info.episode.label} · ${info.episode.name}` : null;
  useDocumentTitle(titleName ? (info?.episode ? `${titleName} · ${info.episode.label}` : titleName) : null);

  // Without `?from`, Back opens the title page — unless this profile cannot see the title (restricted, removed, a
  // mistyped link): that page would only say "not available", so Back goes home instead.
  const titleHidden = detailQuery.isError && isMissingResource(detailQuery.error);
  const home = isKidsProfile ? routes.kids : routes.browse;
  const backHref = from ?? (titleHidden ? home : routes.title(titleId));
  const backLabel = from ? 'Go back' : titleHidden ? 'Back to browsing' : titleName ? `Back to ${titleName}` : 'Back';
  const goBack = useCallback(() => router.replace(backHref), [router, backHref]);

  // ---- tracks, quality -------------------------------------------------------------------------------------

  const planMax = me?.entitlements.maxQuality ?? null;
  const [qualityChoice, setQualityChoice] = useState<QualityChoice>('auto');
  const qualityModel = useMemo(() => {
    const available = detail?.availableQualities?.length
      ? detail.availableQualities
      : info
        ? [info.quality]
        : [];
    const options = qualityOptions(available, planMax);
    return {
      choice: qualityChoice,
      options,
      current: info?.quality ?? null,
      method: info?.method ?? null,
      planCap: planMax && planMax !== '2160p' ? planMax : null,
      planName: me?.entitlements.planName ?? null,
    };
  }, [detail?.availableQualities, info, planMax, qualityChoice, me?.entitlements.planName]);

  const selectQuality = (choice: QualityChoice) => {
    const previous = qualityChoice;
    setQualityChoice(choice);
    void controller.selectQuality(choice === 'auto' ? (planMax ?? '2160p') : choice).then((ok) => {
      if (!ok) setQualityChoice(previous);
    });
  };

  const lastSubtitle = useRef<string | null>(null);
  useEffect(() => {
    if (state.selectedSubtitleId) lastSubtitle.current = state.selectedSubtitleId;
  }, [state.selectedSubtitleId]);

  const toggleSubtitles = (): boolean => {
    if (!info) return false;
    if (state.selectedSubtitleId) {
      void controller.selectSubtitleTrack(null);
      flash(<CaptionsOff aria-hidden="true" />, 'Subtitles off');
      setAnnouncement('Subtitles off');
      return true;
    }
    const tracks = info.subtitleTracks;
    const preferred = profile?.subtitleLanguage ?? null;
    const pick =
      tracks.find((t) => t.id === lastSubtitle.current) ??
      tracks.find((t) => preferred && t.language === preferred && !t.isForced) ??
      tracks.find((t) => !t.isForced) ??
      tracks[0];
    if (!pick) {
      flash(<CaptionsOff aria-hidden="true" />, 'No subtitles');
      return true;
    }
    void controller.selectSubtitleTrack(pick.id);
    flash(<Captions aria-hidden="true" />, pick.label);
    setAnnouncement(`Subtitles: ${pick.label}`);
    return true;
  };

  // ---- episodes --------------------------------------------------------------------------------------------

  const isShow = detail?.type === 'show' || !!info?.episode;
  const playEpisode = (episode: Episode) => {
    replaceEpisodeInUrl(episode.id);
    void controller.start({ titleId, episodeId: episode.id, maxQuality: state.request?.maxQuality });
  };
  const playNext = () => {
    if (!state.nextEpisode && !state.upNext) return false;
    void controller.playNext();
    return true;
  };

  // ---- start over chip -------------------------------------------------------------------------------------

  const [resumeChip, setResumeChip] = useState<{ key: string; atMs: number } | null>(null);
  const resumeShownFor = useRef<string | null>(null);
  useEffect(() => {
    if (!info || state.request?.fromBeginning) return;
    const key = `${info.title.id}:${info.episode?.id ?? ''}`;
    if (resumeShownFor.current === key) return;
    resumeShownFor.current = key;
    if (info.startPositionMs >= 5000 && (info.durationMs <= 0 || info.startPositionMs < info.durationMs - 5000))
      setResumeChip({ key, atMs: info.startPositionMs });
    else setResumeChip(null);
  }, [info, state.request?.fromBeginning]);
  useEffect(() => {
    if (!resumeChip) return;
    const timer = setTimeout(() => setResumeChip(null), START_OVER_CHIP_MS);
    return () => clearTimeout(timer);
  }, [resumeChip]);
  const startOver = () => {
    setResumeChip(null);
    controller.seekTo(0);
    controller.play();
    flash(<RotateCcw aria-hidden="true" />, 'From the beginning');
  };

  // ---- errors & automatic retry ----------------------------------------------------------------------------

  const playerPath = withParams(routes.watch(titleId), { episode: info?.episode?.id ?? episodeParam, from });
  // A link to an episode that is gone (the show itself is still here): offer the show instead of a dead end.
  const missingEpisode = state.error?.code === 'not_found' && !!state.request?.episodeId && detailQuery.isSuccess;
  const errorView: ErrorView | null = useMemo(
    () =>
      state.error
        ? describePlaybackError(state.error, {
            isKidsProfile,
            backLabel,
            backHref,
            playerPath,
            missingEpisode: missingEpisode
              ? { titleName, showPath: withParams(routes.watch(titleId), { from }) }
              : undefined,
          })
        : null,
    // Re-described when what it shows changes (e.g. the title's name arrives after the error); the automatic retry
    // below is keyed on the error itself, so this does not restart its countdown.
    [state.error, isKidsProfile, backLabel, backHref, playerPath, missingEpisode, titleName, titleId, from],
  );
  const latestErrorView = useRef(errorView);
  latestErrorView.current = errorView;
  /** The error a retry is answering (kept on screen while the retry runs, so the overlay does not flicker). */
  const [retryingFrom, setRetryingFrom] = useState<ErrorView | null>(null);
  const attempts = useRef(0);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const retry = useCallback(
    (view: ErrorView | null) => {
      setRetryingFrom(view);
      setRetryAt(null);
      void controller.retry();
    },
    [controller],
  );

  useEffect(() => {
    if (status === 'playing' || status === 'paused' || status === 'ended') {
      attempts.current = 0;
      setRetryingFrom(null);
    }
    if (status === 'error') setRetryingFrom(null);
  }, [status]);

  const autoRetry = status === 'error' && !!errorView?.autoRetry;
  useEffect(() => {
    if (!autoRetry) {
      setRetryAt(null);
      return;
    }
    attempts.current += 1;
    const delay = retryDelayMs(attempts.current);
    setRetryAt(Date.now() + delay);
    const timer = setTimeout(() => retry(latestErrorView.current), delay);
    const onOnline = () => retry(latestErrorView.current);
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [autoRetry, state.error, retry]);

  useEffect(() => {
    if (retryAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [retryAt]);

  const shownError = status === 'error' ? errorView : retryingFrom;

  // ---- keyboard --------------------------------------------------------------------------------------------

  const lastFullscreenExit = useRef(0);
  const wasFullscreen = useRef(false);
  useEffect(() => {
    if (wasFullscreen.current && !fullscreen.isFullscreen) lastFullscreenExit.current = Date.now();
    wasFullscreen.current = fullscreen.isFullscreen;
  }, [fullscreen.isFullscreen]);

  const togglePlay = () => {
    const willPlay = video ? video.paused || status === 'ended' : true;
    controller.togglePlay();
    flash(willPlay ? <Play className="fill-current" aria-hidden="true" /> : <Pause className="fill-current" aria-hidden="true" />);
  };
  const seekBy = (deltaMs: number, side?: OsdMessage['side']) => {
    if (!info) return;
    controller.seekBy(deltaMs);
    flash(
      deltaMs < 0 ? <RotateCcw aria-hidden="true" /> : <RotateCw aria-hidden="true" />,
      `${deltaMs < 0 ? '−' : '+'}${Math.abs(deltaMs / 1000)} s`,
      side,
    );
  };

  const onKeyAction = (action: PlayerKeyAction): boolean | void => {
    if (action.type !== 'escape') wake();
    switch (action.type) {
      case 'togglePlay':
        togglePlay();
        return;
      case 'seekBy':
        seekBy(action.deltaMs);
        return;
      case 'seekToFraction':
        if (state.durationMs > 0) controller.seekTo(action.fraction * state.durationMs);
        return;
      case 'volumeBy': {
        if (!video) return false;
        const base = video.muted ? 0 : video.volume;
        setVolume(base + action.delta);
        const level = Math.round(Math.min(1, Math.max(0, base + action.delta)) * 100);
        flash(level === 0 ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />, `${level}%`);
        return;
      }
      case 'toggleMute': {
        if (!video) return false;
        const willMute = !(video.muted || video.volume === 0);
        toggleMute();
        flash(willMute ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />, willMute ? 'Muted' : 'Sound on');
        return;
      }
      case 'toggleFullscreen':
        if (!supports.fullscreen) return false;
        void fullscreen.toggle();
        return;
      case 'toggleSubtitles':
        return toggleSubtitles();
      case 'nextEpisode':
        if (!playNext()) return false;
        flash(<SkipForward aria-hidden="true" />, 'Next episode');
        return;
      case 'escape':
        if (fullscreen.isFullscreen) {
          void fullscreen.exit();
          return;
        }
        if (Date.now() - lastFullscreenExit.current < 500) return; // the browser already left fullscreen
        goBack();
        return;
    }
  };
  usePlayerKeyboard({ onAction: onKeyAction });

  // ---- pointer & touch on the picture ------------------------------------------------------------------------

  const lastTap = useRef<{ at: number; side: 'left' | 'center' | 'right' } | null>(null);
  const lastPointerType = useRef<string>('mouse');
  const onSurfacePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    lastPointerType.current = event.pointerType;
    if (event.button !== 0) return;
    if (status === 'error' || status === 'ended') return;
    if (event.pointerType === 'mouse') {
      wake();
      togglePlay();
      return;
    }
    // Touch / pen: a tap shows or hides the controls; a double tap on the sides seeks.
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / Math.max(1, rect.width);
    const side = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : 'center';
    const previous = lastTap.current;
    const now = Date.now();
    if (previous && now - previous.at < DOUBLE_TAP_MS && previous.side === side && side !== 'center') {
      lastTap.current = { at: now, side };
      seekBy(side === 'left' ? -10_000 : 10_000, side);
      wake();
      return;
    }
    lastTap.current = { at: now, side };
    if (controlsVisible && playingNow) hideNow();
    else wake();
  };

  // ---- derived view state ----------------------------------------------------------------------------------

  const mode = creditsMode(state);
  const shownPosition = scrubMs ?? state.positionMs;
  const loadingFirstFrame = status === 'idle' || status === 'starting' || status === 'loading';
  const busy = status === 'buffering' || state.switching || (loadingFirstFrame && !!info);
  const markers: SeekBarMarker[] = [];
  if (info?.markers.introStartMs != null && info.markers.introEndMs != null)
    markers.push({ startMs: info.markers.introStartMs, endMs: info.markers.introEndMs, label: 'Intro' });
  if (info?.markers.creditsStartMs != null)
    markers.push({ startMs: info.markers.creditsStartMs, endMs: state.durationMs, label: 'Credits' });
  // Above the control bar while it shows; lower on short screens (phones in landscape), where the bar is slimmer
  // and the play / seek buttons fill the middle.
  const floatingBottom = controlsVisible
    ? 'bottom-32 sm:bottom-36 [@media(max-height:30rem)]:bottom-24!'
    : 'bottom-8 sm:bottom-12';
  const isPaused = status === 'paused' || status === 'ended' || (video?.paused ?? true);
  const ready = !!info && !loadingFirstFrame && status !== 'error';
  const endScreen = mode === 'ended' || mode === 'ended-next';
  /** An error or the end screen covers the picture: the controls behind it are out of reach (also by keyboard). */
  const covered = !!shownError || endScreen;
  const floatingAction =
    state.canSkipIntro || mode === 'countdown' || mode === 'next-button' || mode === 'next-pill' || mode === 'skip-credits';

  return (
    <div
      className={cn(styles.root, 'fixed inset-0 overflow-hidden bg-black text-white select-none', !controlsVisible && 'cursor-none')}
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse') return;
        lastMouse.current = { x: event.clientX, y: event.clientY };
        wake();
      }}
      data-controls={controlsVisible ? 'visible' : 'hidden'}
    >
      <video
        ref={player.ref}
        playsInline
        preload="auto"
        aria-label={titleName ? `${titleName}${episodeLabel ? `, ${episodeLabel}` : ''}` : 'Video'}
        className="absolute inset-0 size-full bg-black object-contain"
      />

      {/* The picture: click plays / pauses, double-click fullscreen; touch shows the controls, double tap seeks. */}
      <div
        aria-hidden="true"
        data-testid="player-surface"
        className="absolute inset-0 touch-manipulation"
        onPointerUp={onSurfacePointerUp}
        onDoubleClick={() => {
          if (lastPointerType.current === 'mouse' && supports.fullscreen && ready) void fullscreen.toggle();
        }}
      />

      <SubtitleOverlay lines={covered ? [] : cues} lifted={controlsVisible && ready} />

      {loadingFirstFrame && !shownError && (
        <LoadingCurtain
          backdrop={info?.title.backdrop ?? detail?.images.backdrop}
          title={titleName}
          subtitle={episodeLabel}
          showArt
        />
      )}
      {busy && !loadingFirstFrame && !shownError && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <Spinner size="xl" label={state.switching ? 'Switching' : 'Buffering'} className="text-white drop-shadow" />
        </div>
      )}

      <Osd message={osd} />

      {(!online || (networkTrouble && status === 'buffering')) && !shownError && (
        <div className="pointer-events-none absolute inset-x-0 top-20 z-30 flex justify-center px-4 sm:top-24">
          <p
            role="status"
            className="flex animate-pop-in items-center gap-2 rounded-full border border-white/10 bg-black/75 px-4 py-2 text-sm font-medium text-white shadow-popover backdrop-blur-md"
          >
            <CloudOff className="size-4 text-warning" aria-hidden="true" />
            {online
              ? 'Reconnecting to the server…'
              : 'You’re offline. Playback continues when the connection is back.'}
          </p>
        </div>
      )}

      {/* Shade behind the controls. */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 z-10 h-36 bg-gradient-to-b from-black/75 to-transparent transition-opacity duration-300',
          controlsVisible ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-10 h-56 bg-gradient-to-t from-black/90 via-black/45 to-transparent transition-opacity duration-300',
          controlsVisible ? 'opacity-100' : 'opacity-0',
        )}
      />

      {/* Top bar: back + what is playing. */}
      <header
        ref={headerRef}
        {...controlsFocusProps}
        inert={covered}
        className={cn(
          'absolute inset-x-0 top-0 z-20 flex items-start gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-300 sm:gap-4 sm:px-6 sm:pt-5',
          controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <ControlButton label={backLabel} shortcut="Esc" icon={<ArrowLeft aria-hidden="true" />} onClick={goBack} />
        <div className="min-w-0 pt-1.5 sm:pt-2">
          <h1 className="truncate font-display text-base font-bold text-white sm:text-xl min-[120rem]:text-2xl min-[160rem]:text-3xl">
            {titleName || <span className="sr-only">Player</span>}
          </h1>
          {episodeLabel && (
            <p className="truncate text-sm text-white/80 sm:text-base min-[120rem]:text-lg min-[160rem]:text-xl">{episodeLabel}</p>
          )}
        </div>
      </header>

      {/* Touch devices: big transport buttons in the middle. */}
      {ready && !covered && (
        <div
          className={cn(
            'absolute inset-0 z-20 hidden items-center justify-center gap-10 transition-opacity duration-300 pointer-coarse:flex',
            controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
          // Taps between the buttons still reach the picture.
          style={{ pointerEvents: 'none' }}
        >
          <ControlButton
            size="lg"
            tooltip={false}
            label="Back 10 seconds"
            icon={<RotateCcw aria-hidden="true" />}
            onClick={() => seekBy(-10_000)}
            className={cn('bg-black/35', controlsVisible && 'pointer-events-auto')}
          />
          <ControlButton
            size="xl"
            tooltip={false}
            label={isPaused ? 'Play' : 'Pause'}
            icon={isPaused ? <Play className="fill-current" aria-hidden="true" /> : <Pause className="fill-current" aria-hidden="true" />}
            onClick={() => {
              togglePlay();
              wake();
            }}
            className={cn('bg-black/35', controlsVisible && 'pointer-events-auto')}
          />
          <ControlButton
            size="lg"
            tooltip={false}
            label="Forward 10 seconds"
            icon={<RotateCw aria-hidden="true" />}
            onClick={() => seekBy(10_000)}
            className={cn('bg-black/35', controlsVisible && 'pointer-events-auto')}
          />
        </div>
      )}

      {/* Mouse: a big play button while paused. */}
      {ready && status === 'paused' && (
        <div className="pointer-events-none absolute inset-0 z-20 hidden items-center justify-center pointer-fine:flex">
          <ControlButton
            size="xl"
            tooltip={false}
            label="Play"
            icon={<Play className="translate-x-0.5 fill-current" aria-hidden="true" />}
            onClick={() => controller.play()}
            className="pointer-events-auto bg-black/45 backdrop-blur-sm hover:bg-black/60"
          />
        </div>
      )}

      {/* Floating actions: skip intro / credits, up next, start over. */}
      {ready && !covered && (
        <div
          className={cn(
            'pointer-events-none absolute right-4 z-20 flex flex-col items-end gap-3 transition-[bottom] duration-300 ease-brand sm:right-8',
            floatingBottom,
          )}
        >
          {state.canSkipIntro && (
            <PillButton onClick={() => controller.skipIntro()} icon={<SkipForward aria-hidden="true" />}>
              Skip intro
            </PillButton>
          )}
          {(mode === 'countdown' || mode === 'next-button') && state.upNext && (
            <UpNextCard
              upNext={state.upNext}
              onPlay={() => void controller.playNext()}
              onDismiss={() => controller.cancelAutoplay()}
            />
          )}
          {mode === 'next-pill' && (
            <PillButton onClick={() => void controller.playNext()} icon={<SkipForward aria-hidden="true" />}>
              Next episode
            </PillButton>
          )}
          {mode === 'skip-credits' && (
            <PillButton onClick={() => controller.skipCredits()} icon={<SkipForward aria-hidden="true" />}>
              Skip credits
            </PillButton>
          )}
        </div>
      )}
      {/* Not at the credits (it is about the beginning), and on phones not next to another floating action. */}
      {resumeChip && mode === 'none' && (status === 'playing' || status === 'paused' || status === 'buffering') && (
        <div
          className={cn(
            'pointer-events-none absolute left-4 z-20 transition-[bottom] duration-300 ease-brand sm:left-8',
            floatingBottom,
            floatingAction && 'max-sm:hidden',
          )}
        >
          <StartOverChip
            resumedAt={formatPlaybackTime(resumeChip.atMs)}
            onStartOver={startOver}
            onDismiss={() => setResumeChip(null)}
          />
        </div>
      )}

      {/* Bottom bar: seek + transport + menus. */}
      <footer
        ref={footerRef}
        {...controlsFocusProps}
        inert={covered}
        aria-label="Player controls"
        className={cn(
          'absolute inset-x-0 bottom-0 z-20 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] transition-opacity duration-300 sm:px-6 sm:pb-4',
          controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <div className="flex items-center gap-3 px-1">
          <span className="w-14 shrink-0 text-xs font-medium text-white/90 tabular-nums sm:text-sm min-[120rem]:w-16 min-[120rem]:text-base min-[160rem]:w-20 min-[160rem]:text-lg">
            {formatPlaybackTime(shownPosition)}
          </span>
          <SeekBar
            positionMs={state.positionMs}
            durationMs={state.durationMs}
            buffered={media.buffered}
            markers={markers}
            disabled={!ready}
            onScrub={setScrubMs}
            onSeek={(ms) => {
              controller.seekTo(ms);
              wake();
            }}
          />
          <span className="w-14 shrink-0 text-right text-xs font-medium text-white/90 tabular-nums sm:text-sm min-[120rem]:w-16 min-[120rem]:text-base min-[160rem]:w-20 min-[160rem]:text-lg">
            {state.durationMs > 0 ? formatRemainingTime(shownPosition, state.durationMs) : '--:--'}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-0.5 sm:gap-1.5">
          <ControlButton
            label={isPaused ? 'Play' : 'Pause'}
            shortcut="K"
            disabled={!info}
            icon={isPaused ? <Play className="fill-current" aria-hidden="true" /> : <Pause className="fill-current" aria-hidden="true" />}
            onClick={togglePlay}
          />
          <ControlButton
            label="Back 10 seconds"
            shortcut="J"
            disabled={!ready}
            className="max-sm:hidden pointer-coarse:hidden"
            icon={<RotateCcw aria-hidden="true" />}
            onClick={() => seekBy(-10_000)}
          />
          <ControlButton
            label="Forward 10 seconds"
            shortcut="L"
            disabled={!ready}
            className="max-sm:hidden pointer-coarse:hidden"
            icon={<RotateCw aria-hidden="true" />}
            onClick={() => seekBy(10_000)}
          />
          <VolumeControl
            volume={media.volume}
            muted={media.muted}
            onVolumeChange={setVolume}
            onToggleMute={toggleMute}
          />

          <div className="min-w-0 flex-1" />

          {state.nextEpisode && (
            <ControlButton
              label="Next episode"
              shortcut="N"
              tooltip={
                <span className="grid gap-0.5 py-0.5">
                  <span className="text-[0.6875rem] font-semibold tracking-wide text-muted uppercase">Next episode · N</span>
                  <span className="font-semibold">
                    {state.nextEpisode.label} · {state.nextEpisode.name}
                  </span>
                </span>
              }
              icon={<SkipForward aria-hidden="true" />}
              onClick={() => void controller.playNext()}
            />
          )}
          {isShow && (
            <ControlButton
              ref={episodesButton}
              label="Episodes"
              icon={<ListVideo aria-hidden="true" />}
              aria-haspopup="dialog"
              aria-expanded={episodesOpen}
              onClick={(event) => {
                episodesOpenedByKeyboard.current = event.detail === 0;
                setEpisodesOpen(true);
              }}
            />
          )}
          {info && (
            <TracksMenu
              audioTracks={info.audioTracks}
              subtitleTracks={info.subtitleTracks}
              selectedAudioIndex={state.selectedAudioIndex}
              selectedSubtitleId={state.selectedSubtitleId}
              switching={state.switching}
              onSelectAudio={(index) => void controller.selectAudioTrack(index)}
              onSelectSubtitle={(id) => void controller.selectSubtitleTrack(id)}
              onOpenChange={menuOpenChange('tracks')}
            />
          )}
          {info && (
            <>
              <SpeedMenu
                rate={media.playbackRate}
                onSelect={setRate}
                onOpenChange={menuOpenChange('speed')}
                className="max-sm:hidden"
              />
              <QualityMenu
                model={qualityModel}
                switching={state.switching}
                onSelect={selectQuality}
                onOpenChange={menuOpenChange('quality')}
                className="max-sm:hidden"
              />
              <SettingsMenu
                rate={media.playbackRate}
                onSelectRate={setRate}
                quality={qualityModel}
                onSelectQuality={selectQuality}
                switching={state.switching}
                onOpenChange={menuOpenChange('settings')}
                className="sm:hidden"
              />
            </>
          )}
          {supports.pip && (
            <ControlButton
              label={media.pictureInPicture ? 'Exit picture-in-picture' : 'Picture-in-picture'}
              disabled={!ready}
              className="max-sm:hidden"
              icon={<PictureInPicture2 aria-hidden="true" />}
              onClick={() => void togglePictureInPicture(video)}
            />
          )}
          {supports.fullscreen && (
            <ControlButton
              label={fullscreen.isFullscreen ? 'Exit full screen' : 'Full screen'}
              shortcut="F"
              icon={fullscreen.isFullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
              onClick={() => void fullscreen.toggle()}
            />
          )}
        </div>
      </footer>

      {endScreen && !shownError && (
        <EndScreen
          title={titleName}
          nextEpisode={mode === 'ended-next' ? (state.upNext?.episode ?? null) : null}
          backdrop={info?.title.backdrop ?? detail?.images.backdrop}
          onPlayNext={() => void controller.playNext()}
          onReplay={() => controller.play()}
          onBack={goBack}
          backLabel={backLabel}
        />
      )}

      {shownError && (
        <ErrorOverlay
          view={shownError}
          onRetry={() => retry(shownError)}
          onBack={goBack}
          retrying={status !== 'error'}
          retryInSeconds={retryAt !== null ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : null}
        />
      )}

      {isShow && (
        <EpisodesPanel
          open={episodesOpen}
          onOpenChange={setEpisodesOpen}
          detail={detail}
          currentEpisodeId={info?.episode?.id ?? null}
          currentSeason={info?.episode?.seasonNumber ?? null}
          onPlay={playEpisode}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (episodesOpenedByKeyboard.current) episodesButton.current?.focus();
          }}
        />
      )}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
