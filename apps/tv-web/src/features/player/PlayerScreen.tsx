import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import {
  formatPlaybackTime,
  leaveProfileOnProfileRequired,
  usePlayback,
  useSession,
  useSessionStore,
  useTitle,
  type PlayRequest,
} from '@viaucloudy/app-core';
import { documentVisibility } from '@viaucloudy/app-core/web';
import { Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRemoteKeys, useRouter } from '../../app/navigation';
import { Focusable } from '../../focus/Focusable';
import { playbackCapabilities } from '../../lib/capabilities';
import { usePlayerEngine } from '../../lib/preferences';
import { paths } from '../../lib/router';
import { createTvPlayerAdapter } from '../../player/adapter';
import { qualityOptions } from '../../player/quality';
import { nextSeekPreview, SEEK_COMMIT_MS, type SeekPreview } from '../../player/seek';
import { Spinner } from '../../ui/Feedback';
import { ControlsBar, TopBar } from './Controls';
import { EndedOverlay, ErrorOverlay, SkipButton, UpNextCard } from './Overlays';
import { QualityPanel, TracksPanel } from './Panels';
import { SubtitleOverlay, useSideloadedSubtitle, useSubtitleCues } from './Subtitles';
import './player.css';

/** Controls hide after this long without a key press while playing. */
export const CONTROLS_TIMEOUT_MS = 5000;
const SURFACE_KEY = 'player-surface';
const PLAY_KEY = 'player-play';

export type Panel = 'tracks' | 'quality' | null;

/** The request for the route: `t=0` starts over, `t=N` starts there, no `t` resumes from the profile's progress. */
export function playRequest(titleId: string, episodeId: string | null, startSeconds: number | null): PlayRequest {
  const request: PlayRequest = { titleId, episodeId };
  if (startSeconds === 0) return { ...request, startPositionMs: 0, fromBeginning: true };
  if (startSeconds !== null && startSeconds > 0) return { ...request, startPositionMs: Math.round(startSeconds * 1000) };
  return request;
}

/**
 * Where focus goes when the controls show / hide (null: it stays). Pure (unit tested).
 * - shown: the Play / Pause button, unless focus is already on one of the controls;
 * - hidden: the Skip intro / Skip credits / Up next button when one is on screen, else the video surface (OK
 *   toggles playback, the arrows seek).
 * Buttons of the end and error screens are never kept: once those close (Watch again, Try again) they are gone.
 */
export function controlsFocusTarget(focus: string, controlsShown: boolean, overlayKey: string | null): string | null {
  const stale = focus === '' || focus.startsWith('player-ended-') || focus.startsWith('player-error-');
  if (controlsShown) return stale || !focus.startsWith('player-') || focus === SURFACE_KEY ? PLAY_KEY : null;
  if (focus.startsWith('overlay-')) return null;
  return overlayKey ?? SURFACE_KEY;
}

/**
 * The player: app-core's `PlaybackController` (start with this TV's capabilities, heartbeats every 10 s and on
 * pause / seek / hide, resume points, stream limits, server stop instructions) driving the TV `<video>` adapter.
 *
 * Remote: with the controls hidden OK / Play-Pause toggle playback, Left / Right (and Fast-forward / Rewind) seek
 * with acceleration (the jump happens once the presses stop, with a "+1:30" preview), Up / Down show the controls.
 * With the controls shown the D-pad moves between them (Left / Right on the timeline seek). Back closes a panel,
 * then hides the controls, then leaves (the final position is saved). Stop leaves too.
 */
export function PlayerScreen({
  titleId,
  episodeId,
  startSeconds,
}: {
  titleId: string;
  episodeId: string | null;
  startSeconds: number | null;
}) {
  const router = useRouter();
  const session = useSession();
  const detail = useTitle(titleId);
  const engine = usePlayerEngine();
  const [engineAtStart] = useState(engine);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const confirmStreamError = useRef<() => unknown>(() => undefined);
  const adapter = useMemo(
    () => (video ? createTvPlayerAdapter(video, { engine: engineAtStart, confirmStreamError: () => confirmStreamError.current() }) : null),
    [video, engineAtStart],
  );

  const { state, controller } = usePlayback({
    adapter,
    capabilities: () => playbackCapabilities(),
    visibility: documentVisibility,
    // Autoplay moved on: keep the address in step without remounting the player.
    onEpisodeChange: (episode) => {
      try {
        window.history.replaceState(null, '', `#${paths.watch(episode.titleId, { episodeId: episode.episodeId })}`);
      } catch {
        // Not important.
      }
    },
  });

  // The profile lost its selection on the server (a PIN was set on it elsewhere): back to "Who's watching?".
  const sessionStore = useSessionStore();
  useEffect(() => {
    if (state.status === 'error' && state.error) leaveProfileOnProfileRequired(sessionStore, state.error);
  }, [state.status, state.error, sessionStore]);
  confirmStreamError.current = () => controller.sendHeartbeat();
  const { info, status } = state;

  // Start once (the route remounts the player for another title).
  useEffect(() => {
    void controller.start(playRequest(titleId, episodeId, startSeconds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller]);

  // The app is closed / reloaded: the final stop must still reach the server.
  useEffect(() => {
    const onPageHide = () => void controller.stop({ keepalive: true });
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [controller]);

  const leave = useCallback(() => {
    void controller.stop();
    if (!router.back()) router.reset('/home');
  }, [controller, router]);

  // ---- subtitles, connection ------------------------------------------------------------------------------------

  const subtitle = useSideloadedSubtitle(adapter);
  const { cues } = useSubtitleCues(subtitle);
  const [networkTrouble, setNetworkTrouble] = useState(false);
  useEffect(() => (adapter ? adapter.subscribeNetworkTrouble(setNetworkTrouble) : undefined), [adapter]);

  // ---- overlays (Skip intro / Skip credits / Up next) -----------------------------------------------------------

  const upNext = state.upNext;
  const skipIntro = state.canSkipIntro && !upNext;
  const skipCredits = state.inCredits && !upNext && !!state.nextEpisode && !state.canSkipIntro;
  const overlayKey = upNext ? 'overlay-upnext-play' : skipIntro ? 'overlay-skip-intro' : skipCredits ? 'overlay-skip-credits' : null;
  const overlayRef = useRef(overlayKey);
  overlayRef.current = overlayKey;

  // ---- controls visibility -------------------------------------------------------------------------------------

  const [controls, setControls] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [flash, setFlash] = useState<{ id: number; playing: boolean } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playing = status === 'playing' || status === 'buffering';
  const blocking = status === 'error' || status === 'ended';

  const armHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setControls((shown) => (shown ? false : shown));
    }, CONTROLS_TIMEOUT_MS);
  }, []);
  const showControls = useCallback(() => {
    setControls(true);
    armHide();
  }, [armHide]);
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);
  // Paused, a panel open or an error / end screen: the controls stay.
  useEffect(() => {
    if (panel || !playing) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = null;
    } else if (controls) armHide();
  }, [panel, playing, controls, armHide]);
  useEffect(() => {
    if (status === 'paused' && info) setControls(true);
  }, [status, info]);

  // Focus follows the controls: the play button when they appear; when they go, the Skip / Up next button on screen,
  // else the (invisible) video surface. Leaving the end / error screen (Watch again, Try again) never leaves focus on
  // one of its buttons, which are gone.
  // The controls bar needs the stream's info: right after Watch again / Try again / the next episode it is not
  // there yet, and focus must wait for it rather than go to a button that does not exist.
  const controlsShown = controls && !!info && !blocking;
  useEffect(() => {
    if (blocking) return;
    const target = controlsFocusTarget(getCurrentFocusKey() ?? '', controlsShown, overlayRef.current);
    if (!controls) setPanel(null);
    if (target) void setFocus(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlsShown, blocking]);

  // ---- seeking -------------------------------------------------------------------------------------------------------

  const [seek, setSeek] = useState<SeekPreview | null>(null);
  const seekRef = useRef<SeekPreview | null>(null);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => () => {
    if (commitTimer.current) clearTimeout(commitTimer.current);
  }, []);
  const seekStep = useCallback(
    (direction: 1 | -1) => {
      const snapshot = latest.current;
      if (!snapshot.info || snapshot.durationMs <= 0) return;
      const next = nextSeekPreview(seekRef.current, direction, Date.now(), snapshot.positionMs, snapshot.durationMs);
      seekRef.current = next;
      setSeek(next);
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(() => {
        commitTimer.current = null;
        const target = seekRef.current;
        seekRef.current = null;
        setSeek(null);
        if (target) controller.seekTo(target.targetMs);
      }, SEEK_COMMIT_MS);
    },
    [controller],
  );

  // ---- overlays take focus when they appear ------------------------------------------------------------------------

  useEffect(() => {
    if (panel || blocking) return;
    const focus = getCurrentFocusKey() ?? '';
    if (overlayKey) {
      if (!focus.startsWith('overlay-') && (!controls || focus === PLAY_KEY || focus === SURFACE_KEY)) void setFocus(overlayKey);
    } else if (focus.startsWith('overlay-')) {
      void setFocus(controls ? PLAY_KEY : SURFACE_KEY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayKey]);

  // ---- remote ---------------------------------------------------------------------------------------------------------

  const ui = useRef({ controls, panel, blocking });
  ui.current = { controls, panel, blocking };
  useRemoteKeys(
    (key, event) => {
      if (!key) return false;
      const { controls: shown, panel: openPanel, blocking: blocked } = ui.current;
      switch (key) {
        case 'play':
          controller.play();
          showControls();
          return true;
        case 'pause':
          controller.pause();
          showControls();
          return true;
        case 'playPause': {
          if (event.repeat) return true;
          const wasPaused = adapter?.isPaused() ?? false;
          controller.togglePlay();
          if (!shown) setFlash({ id: Date.now(), playing: wasPaused });
          return true;
        }
        case 'stop':
          leave();
          return true;
        case 'fastForward':
        case 'rewind':
          if (blocked) return true;
          seekStep(key === 'fastForward' ? 1 : -1);
          return true;
        case 'back':
          if (event.repeat) return true;
          if (openPanel) {
            setPanel(null);
            setTimeout(() => void setFocus(openPanel === 'tracks' ? 'player-tracks' : 'player-quality'), 0);
            return true;
          }
          if (shown && !blocked) {
            setControls(false);
            return true;
          }
          leave();
          return true;
        default:
          break;
      }
      if (blocked || openPanel) return false; // the D-pad moves inside the error / end screen or the panel
      const focus = getCurrentFocusKey() ?? '';
      if (!shown) {
        // Skip intro / Skip credits / Up next have focus: OK presses them, Up / Down bring the controls, Left / Right
        // seek — except between the two buttons of the up-next card.
        if (focus.startsWith('overlay-') && (key === 'enter' || (focus.startsWith('overlay-upnext') && (key === 'left' || key === 'right'))))
          return false;
        if (key === 'left' || key === 'right') {
          seekStep(key === 'right' ? 1 : -1);
          return true;
        }
        if (key === 'enter') {
          if (event.repeat) return true;
          const wasPaused = adapter?.isPaused() ?? false;
          controller.togglePlay();
          setFlash({ id: Date.now(), playing: wasPaused });
          return true;
        }
        showControls(); // up / down
        return true;
      }
      showControls();
      if (focus === 'player-seek' && (key === 'left' || key === 'right')) {
        seekStep(key === 'right' ? 1 : -1);
        return true;
      }
      return false;
    },
    { priority: 10 },
  );

  // ---- derived ------------------------------------------------------------------------------------------------------------

  const qualities = useMemo(
    () => qualityOptions(detail.data?.availableQualities ?? [], info?.quality ?? null, session.me?.entitlements.maxQuality ?? null),
    [detail.data?.availableQualities, info?.quality, session.me?.entitlements.maxQuality],
  );
  const loading = status === 'starting' || status === 'loading' || status === 'buffering';
  const positionMs = seek ? seek.targetMs : state.positionMs;

  return (
    <div className={`screen player ${controls ? 'has-controls' : ''}`} data-testid="player" data-status={status}>
      <video ref={setVideo} className="player-video" playsInline preload="auto" data-testid="player-video" />
      {adapter ? <SubtitleOverlay cues={cues} adapter={adapter} raised={controls} /> : null}
      <Focusable
        focusKey={SURFACE_KEY}
        className="player-surface"
        disabled={controlsShown || blocking}
        label={`${info?.title.title ?? 'Video'}, ${playing ? 'playing' : 'paused'}. Press OK to ${playing ? 'pause' : 'play'}, up for the controls.`}
        onEnter={() => controller.togglePlay()}
      />

      {loading && !blocking ? (
        <div className="player-loading" aria-label="Loading">
          <Spinner />
          {networkTrouble ? <div className="player-pill t-body">Reconnecting…</div> : null}
        </div>
      ) : null}
      {flash ? <PlayFlash key={flash.id} playing={flash.playing} /> : null}

      {info && (controls || seek) && !blocking ? <TopBar info={info} /> : null}
      {info && (controls || seek) && !blocking ? (
        <ControlsBar
          state={state}
          positionMs={positionMs}
          seek={seek}
          showButtons={controls}
          playing={playing}
          canChooseQuality={qualities.length > 1}
          onTogglePlay={() => controller.togglePlay()}
          onSeekBy={(ms) => controller.seekBy(ms)}
          onOpenPanel={(p) => {
            setPanel(p);
            setTimeout(() => void setFocus(p === 'tracks' ? 'panel-tracks' : 'panel-quality'), 0);
          }}
          onNext={() => void controller.playNext()}
          onSurfaceFocus={showControls}
        />
      ) : null}

      {!panel && !blocking && skipIntro ? (
        <SkipButton focusKey="overlay-skip-intro" label="Skip intro" onPress={() => controller.skipIntro()} raised={controls} />
      ) : null}
      {!panel && !blocking && skipCredits ? (
        <SkipButton focusKey="overlay-skip-credits" label="Skip credits" onPress={() => controller.skipCredits()} raised={controls} />
      ) : null}
      {!panel && !blocking && upNext ? (
        <UpNextCard upNext={upNext} onPlay={() => void controller.playNext()} onDismiss={() => controller.cancelAutoplay()} raised={controls} />
      ) : null}

      {panel === 'tracks' && info ? (
        <TracksPanel
          info={info}
          selectedAudioIndex={state.selectedAudioIndex}
          selectedSubtitleId={state.selectedSubtitleId}
          switching={state.switching}
          error={state.switchError?.message ?? null}
          onAudio={(index) => void controller.selectAudioTrack(index)}
          onSubtitle={(id) => void controller.selectSubtitleTrack(id)}
        />
      ) : null}
      {panel === 'quality' && info ? (
        <QualityPanel
          options={qualities}
          playing={info.quality}
          chosen={state.request?.maxQuality ?? null}
          switching={state.switching}
          error={state.switchError?.message ?? null}
          onSelect={(q) => void controller.selectQuality(q)}
        />
      ) : null}

      {status === 'error' && state.error ? (
        <ErrorOverlay error={state.error} onRetry={() => void controller.retry()} onBack={leave} title={info?.title.title ?? detail.data?.title ?? null} />
      ) : null}
      {status === 'ended' ? (
        <EndedOverlay
          title={info?.title.title ?? detail.data?.title ?? ''}
          nextLabel={state.nextEpisode ? `${state.nextEpisode.label} · ${state.nextEpisode.name}` : null}
          onNext={state.nextEpisode ? () => void controller.playNext() : undefined}
          onReplay={() => controller.play()}
          onBack={leave}
        />
      ) : null}
      <div className="visually-hidden" aria-live="polite">
        {status === 'paused' ? `Paused at ${formatPlaybackTime(state.positionMs)}` : ''}
      </div>
    </div>
  );
}

function PlayFlash({ playing }: { playing: boolean }) {
  const Icon = playing ? Play : Pause;
  return (
    <div className="player-flash" aria-hidden="true">
      <Icon size={72} fill="currentColor" />
    </div>
  );
}
