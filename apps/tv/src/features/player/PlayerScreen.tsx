import {
  formatPlaybackTime,
  formatRemainingTime,
  leaveProfileOnProfileRequired,
  usePlayback,
  useSession,
  useSessionStore,
  useTitle,
  type SideloadedSubtitle,
} from '@viaucloudy/app-core';
import type { Quality } from '@viaucloudy/contracts';
import { useKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Captions, Gauge, Pause, Play, RotateCcw, RotateCw, SkipForward } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { appStateVisibility, deviceCapabilities } from '../../lib/playbackEnv';
import { useBackHandler } from '../../tv/back';
import { Focusable } from '../../tv/Focusable';
import { TVFocusGuideView } from '../../tv/primitives';
import { useRemote, type RemoteKey } from '../../tv/remote';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/States';
import { Text } from '../../ui/Text';
import { useToast } from '../../ui/Toast';
import { colors, safe, u } from '../../ui/theme';
import { createExpoVideoAdapter } from '../../player/expoVideoAdapter';
import { isRetryable } from '../../player/errors';
import { qualityOptions } from '../../player/quality';
import { formatSeekDelta, nextSeekPreview, SEEK_COMMIT_MS, type SeekPreview } from '../../player/seek';
import { parseWatchParams } from './links';
import { EndedView, PlaybackErrorView, TrackMenu, UpNextCard, type MenuKind } from './PlayerOverlays';
import { SubtitleOverlay, useSubtitleCues } from './Subtitles';

/** Controls hide after this long without a key press while playing. */
const CONTROLS_TIMEOUT_MS = 5_000;

export function PlayerScreen() {
  const params = useLocalSearchParams<{ titleId: string; episode?: string; t?: string }>();
  const parsed = parseWatchParams(params);
  const router = useRouter();
  if (!parsed) return null;
  return <Player key={parsed.titleId} titleId={parsed.titleId} episodeId={parsed.episodeId} startPositionMs={parsed.startPositionMs} onExit={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />;
}

/**
 * The 10-foot player: expo-video with a remote-first overlay.
 *
 * Controls hidden: Select / Play-Pause toggles playback, Left / Right seek (accelerating while pressed
 * repeatedly; the jump happens once the presses stop), Up / Down show the controls.
 * Controls shown: the focus engine moves between the buttons; on the timeline Left / Right seek.
 * Skip intro / credits and the next-episode countdown take focus when they appear. Back closes a menu, then
 * hides the controls, then leaves the player (the session's final position is saved).
 */
function Player({
  titleId,
  episodeId,
  startPositionMs,
  onExit,
}: {
  titleId: string;
  episodeId: string | null;
  startPositionMs: number | undefined;
  onExit: () => void;
}) {
  // Leaving the player before the wake lock is granted must not raise an unhandled rejection.
  useKeepAwake(undefined, { suppressDeactivateWarnings: true });
  const router = useRouter();
  const toast = useToast();
  const { me } = useSession();
  const planMax: Quality | null = me?.entitlements.maxQuality ?? null;
  // The title's qualities (cached from its page) bound the Quality panel.
  const detail = useTitle(titleId, { staleTime: 5 * 60_000 });
  const titleRef = useRef<{ title?: string; artist?: string }>({});

  const videoPlayer = useVideoPlayer(null, (player) => {
    player.timeUpdateEventInterval = 0.5;
    player.keepScreenOnWhilePlaying = true;
  });
  // Text subtitles are side-loaded (WebVTT) and drawn by the app (expo-video takes no external text tracks).
  const [subtitleTrack, setSubtitleTrack] = useState<SideloadedSubtitle | null>(null);
  const adapter = useMemo(
    () =>
      createExpoVideoAdapter(videoPlayer, {
        metadata: () => titleRef.current,
        onSubtitleTrack: setSubtitleTrack,
        markLoadingOnReplace: Platform.OS === 'web',
      }),
    [videoPlayer],
  );
  const subtitles = useSubtitleCues(subtitleTrack);
  useEffect(() => {
    if (subtitles.failed) toast.show('Couldn’t load the subtitles. Try another track.');
  }, [subtitles.failed, toast]);
  const capabilities = useCallback(() => deviceCapabilities(), []);
  const { state, controller } = usePlayback({
    adapter,
    capabilities,
    visibility: appStateVisibility,
    onEpisodeChange: (episode) => router.setParams({ episode: episode.episodeId, t: undefined }),
  });

  useEffect(() => {
    if (state.autoQuality) toast.show(`Lowered to ${state.autoQuality.to} to stop buffering.`);
  }, [state.autoQuality, toast]);

  // The profile lost its selection on the server (a PIN was set on it elsewhere): back to "Who's watching?".
  const sessionStore = useSessionStore();
  useEffect(() => {
    if (state.status === 'error' && state.error) leaveProfileOnProfileRequired(sessionStore, state.error);
  }, [state.status, state.error, sessionStore]);

  useEffect(() => {
    void controller.start({
      titleId,
      episodeId,
      ...(startPositionMs === 0 ? { fromBeginning: true, startPositionMs: 0 } : startPositionMs != null ? { startPositionMs } : {}),
    });
    // The start position only applies to the first start of this title / episode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, titleId, episodeId]);

  const info = state.info;
  const episodeLine = info?.episode ? `${info.episode.label} · ${info.episode.name}` : null;
  titleRef.current = { title: info?.title.title, artist: episodeLine ?? undefined };

  // ---- overlay state ---------------------------------------------------------------------------------------
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<MenuKind | null>(null);
  const [seek, setSeek] = useState<SeekPreview | null>(null);
  const seekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playing = state.status === 'playing';
  const blocking = state.status === 'error' || (state.status === 'ended' && !state.upNext);

  const scheduleHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), CONTROLS_TIMEOUT_MS);
  }, []);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  // Keep the controls up while paused or a menu is open; hide them a while after playback resumes. Buffering
  // after a seek keeps whatever was showing (the spinner says it is loading).
  const paused = state.status === 'paused' || state.status === 'ended';
  useEffect(() => {
    if (paused || menu) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (paused) setControlsVisible(true);
      return;
    }
    if (playing) scheduleHide();
  }, [paused, playing, menu, scheduleHide]);

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (seekTimer.current) clearTimeout(seekTimer.current);
    },
    [],
  );

  const stepSeek = useCallback(
    (direction: 1 | -1) => {
      if (!info) return;
      setSeek((current) => {
        const next = nextSeekPreview(current, direction, Date.now(), state.positionMs, state.durationMs);
        if (seekTimer.current) clearTimeout(seekTimer.current);
        seekTimer.current = setTimeout(() => {
          controller.seekTo(next.targetMs);
          setSeek(null);
        }, SEEK_COMMIT_MS);
        return next;
      });
    },
    [controller, info, state.positionMs, state.durationMs],
  );

  const cancelSeek = useCallback(() => {
    if (seekTimer.current) clearTimeout(seekTimer.current);
    setSeek(null);
  }, []);

  const [timelineFocused, setTimelineFocused] = useState(false);

  const onKey = useCallback(
    (key: RemoteKey) => {
      if (blocking || menu) return;
      switch (key) {
        case 'playPause':
          controller.togglePlay();
          showControls();
          return;
        case 'fastForward':
          stepSeek(1);
          return;
        case 'rewind':
          stepSeek(-1);
          return;
        case 'left':
        case 'right':
          if (!controlsVisible || timelineFocused) stepSeek(key === 'right' ? 1 : -1);
          if (controlsVisible) scheduleHide();
          return;
        case 'up':
        case 'down':
          if (!controlsVisible) showControls();
          else scheduleHide();
          return;
        case 'select':
          // Select presses go to the focused element (the full-screen catcher toggles playback).
          if (controlsVisible) scheduleHide();
          return;
        default:
          return;
      }
    },
    [blocking, menu, controller, showControls, stepSeek, controlsVisible, timelineFocused, scheduleHide],
  );
  useRemote(onKey);

  useBackHandler(() => {
    if (seek) {
      cancelSeek();
      return true;
    }
    if (controlsVisible && playing) {
      setControlsVisible(false);
      return true;
    }
    onExit();
    return true;
  });

  const switchWith = (run: () => Promise<boolean>) => {
    setMenu(null);
    void run().then((ok) => {
      if (!ok) toast.show('Couldn’t switch. Playback continues as before.');
    });
  };

  const skipLabel = state.canSkipIntro ? 'Skip intro' : state.inCredits && !state.upNext && state.nextEpisode ? 'Skip credits' : null;
  const loading = state.status === 'starting' || state.status === 'loading' || state.status === 'buffering' || state.switching;
  const displayPosition = seek ? seek.targetMs : state.positionMs;
  const progress = state.durationMs > 0 ? Math.min(1, displayPosition / state.durationMs) : 0;
  const catcherFocus = !controlsVisible && !skipLabel && !state.upNext && !menu && !blocking;
  // The next-episode card replaces the controls (it holds focus and the countdown).
  const controlsShown = controlsVisible && !blocking && !state.upNext;

  return (
    <View style={styles.screen} testID="player-screen">
      <VideoView player={videoPlayer} nativeControls={false} contentFit="contain" style={styles.video} />

      {/* Holds focus while the controls are hidden, so Select toggles playback. */}
      {!controlsVisible && !blocking ? (
        <Focusable
          style={StyleSheet.absoluteFill}
          contentStyle={StyleSheet.absoluteFill}
          ring={false}
          focusScale={1}
          hasTVPreferredFocus={catcherFocus}
          onPress={() => {
            controller.togglePlay();
            showControls();
          }}
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          testID="player-surface"
        >
          {null}
        </Focusable>
      ) : null}

      {!blocking ? <SubtitleOverlay cues={subtitles.cues} adapter={adapter} raised={controlsVisible || Boolean(state.upNext)} /> : null}

      {loading && !blocking ? (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
          <Spinner />
        </View>
      ) : null}

      {seek && !controlsVisible ? (
        <LinearGradient colors={['rgba(7,9,15,0)', 'rgba(7,9,15,0.85)']} style={styles.bottomShade} pointerEvents="none" />
      ) : null}
      {seek && !controlsVisible ? (
        <View style={styles.seekOnly} pointerEvents="none">
          <Timeline progress={progress} positionMs={displayPosition} durationMs={state.durationMs} seek={seek} basePositionMs={state.positionMs} />
        </View>
      ) : null}

      {controlsShown ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <LinearGradient colors={['rgba(7,9,15,0.85)', 'rgba(7,9,15,0)']} style={styles.topShade} pointerEvents="none" />
          <LinearGradient colors={['rgba(7,9,15,0)', 'rgba(7,9,15,0.92)']} style={styles.bottomShade} pointerEvents="none" />
          <View style={styles.header} pointerEvents="none">
            <Text variant="heading" numberOfLines={1}>
              {info?.title.title ?? ' '}
            </Text>
            {episodeLine ? (
              <Text variant="bodyLarge" tone="muted" numberOfLines={1}>
                {episodeLine}
              </Text>
            ) : null}
          </View>
          <View style={styles.controls}>
            <Focusable
              onFocus={() => setTimelineFocused(true)}
              onBlur={() => setTimelineFocused(false)}
              onPress={() => controller.togglePlay()}
              focusScale={1}
              ring={false}
              accessibilityRole="adjustable"
              accessibilityLabel={`Timeline, ${formatPlaybackTime(displayPosition)} of ${formatPlaybackTime(state.durationMs)}`}
              accessibilityHint="Press left or right to seek"
              testID="player-timeline"
            >
              {({ focused }) => (
                <Timeline
                  progress={progress}
                  positionMs={displayPosition}
                  durationMs={state.durationMs}
                  seek={seek}
                  basePositionMs={state.positionMs}
                  focused={focused}
                />
              )}
            </Focusable>
            <TVFocusGuideView autoFocus style={styles.buttons}>
              <Button label="Back 10 seconds" icon={RotateCcw} iconOnly onPress={() => controller.seekBy(-10_000)} />
              <Button
                label={playing ? 'Pause' : 'Play'}
                icon={playing ? Pause : Play}
                iconOnly
                size="lg"
                variant="primary"
                hasTVPreferredFocus={!skipLabel && !state.upNext}
                onPress={() => controller.togglePlay()}
                testID="player-play-pause"
              />
              <Button label="Forward 10 seconds" icon={RotateCw} iconOnly onPress={() => controller.seekBy(10_000)} />
              <View style={{ flex: 1 }} />
              <Button label="Audio & subtitles" icon={Captions} onPress={() => setMenu('tracks')} testID="player-tracks" />
              <Button label="Quality" icon={Gauge} onPress={() => setMenu('quality')} testID="player-quality" />
              {state.nextEpisode ? (
                <Button label="Next episode" icon={SkipForward} onPress={() => void controller.playNext()} testID="player-next" />
              ) : null}
            </TVFocusGuideView>
          </View>
        </View>
      ) : null}

      {skipLabel && !blocking && !menu ? (
        <View style={[styles.skip, controlsShown && { bottom: u(330) }]}>
          <Button
            label={skipLabel}
            icon={SkipForward}
            size="lg"
            hasTVPreferredFocus
            onPress={() => (state.canSkipIntro ? controller.skipIntro() : controller.skipCredits())}
            testID="player-skip"
          />
        </View>
      ) : null}

      {state.upNext && !menu ? (
        <UpNextCard upNext={state.upNext} onPlay={() => void controller.playNext()} onDismiss={() => controller.cancelAutoplay()} />
      ) : null}

      {menu && state.info ? (
        <TrackMenu
          kind={menu}
          state={state}
          qualities={qualityOptions(detail.data?.availableQualities ?? [], state.info.quality, planMax)}
          onAudio={(index) => switchWith(() => controller.selectAudioTrack(index))}
          onSubtitle={(id) => switchWith(() => controller.selectSubtitleTrack(id))}
          onQuality={(quality) => switchWith(() => controller.selectQuality(quality))}
          onClose={() => setMenu(null)}
        />
      ) : null}

      {state.status === 'error' && state.error ? (
        <PlaybackErrorView
          error={state.error}
          // Screens in use: once another screen stops, Try again plays here.
          onRetry={isRetryable(state.error) ? () => void controller.retry() : undefined}
          onBack={onExit}
        />
      ) : null}
      {state.status === 'ended' && !state.upNext ? (
        <EndedView
          title={info?.title.title ?? ''}
          onReplay={() => controller.play()}
          onBack={() => (router.canGoBack() ? router.back() : router.replace(`/title/${titleId}`))}
        />
      ) : null}
    </View>
  );
}

function Timeline({
  progress,
  positionMs,
  durationMs,
  seek,
  basePositionMs,
  focused,
}: {
  progress: number;
  positionMs: number;
  durationMs: number;
  seek: SeekPreview | null;
  basePositionMs: number;
  focused?: boolean;
}) {
  const percent = `${Math.round(progress * 1000) / 10}%` as const;
  return (
    <View style={styles.timeline}>
      <View style={styles.times}>
        <Text variant="title" weight="semibold">
          {formatPlaybackTime(positionMs, { withHours: durationMs >= 3_600_000 })}
        </Text>
        {seek ? (
          <Text variant="title" weight="bold" tone="primary">
            {formatSeekDelta(seek.targetMs, basePositionMs)}
          </Text>
        ) : null}
        <Text variant="title" tone="muted">
          {durationMs > 0 ? formatRemainingTime(positionMs, durationMs) : ''}
        </Text>
      </View>
      <View style={[styles.track, focused && styles.trackFocused]}>
        <View style={[styles.fill, { width: percent }]} />
        <View style={[styles.thumb, focused && styles.thumbFocused, { left: percent }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  // Explicit size: a <video> (browser preview) keeps its intrinsic size with only left/right/top/bottom.
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  center: { alignItems: 'center', justifyContent: 'center' },
  topShade: { position: 'absolute', top: 0, left: 0, right: 0, height: u(260) },
  bottomShade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: u(420) },
  header: { position: 'absolute', top: safe.y + u(8), left: safe.x + u(24), right: safe.x, gap: u(4) },
  controls: { position: 'absolute', left: safe.x + u(24), right: safe.x + u(24), bottom: safe.y + u(12), gap: u(28) },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: u(20) },
  seekOnly: { position: 'absolute', left: safe.x + u(24), right: safe.x + u(24), bottom: safe.y + u(40) },
  timeline: { gap: u(14), paddingVertical: u(8) },
  times: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  track: { height: u(8), borderRadius: u(4), backgroundColor: colors.progressTrack },
  trackFocused: { height: u(12), borderRadius: u(6) },
  fill: { height: '100%', borderRadius: u(6), backgroundColor: colors.primary },
  thumb: {
    position: 'absolute',
    top: u(-8),
    width: u(24),
    height: u(24),
    marginLeft: u(-12),
    borderRadius: u(12),
    backgroundColor: colors.text,
  },
  thumbFocused: { top: u(-10), width: u(32), height: u(32), marginLeft: u(-16), borderRadius: u(16), borderWidth: u(4), borderColor: colors.focusRing },
  skip: { position: 'absolute', right: safe.x + u(24), bottom: safe.y + u(48) },
});
