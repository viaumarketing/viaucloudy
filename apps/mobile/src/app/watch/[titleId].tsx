import {
  leaveProfileOnProfileRequired,
  useApi,
  usePlayback,
  useSession,
  useSessionStore,
  useTitle,
  type PlaybackError,
} from '@viaucloudy/app-core';
import type { Quality } from '@viaucloudy/contracts';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import * as Network from 'expo-network';
import { NavigationBar } from 'expo-navigation-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { isPictureInPictureSupported, useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { isTabletDevice } from '../../lib/identity';
import { appStateVisibility, deviceCapabilities } from '../../lib/playbackEnv';
import { selectableQualities, streamLimits } from '../../lib/playbackPrefs';
import { routes, safeFrom, startPositionFromParam } from '../../lib/routes';
import { useAppSettings } from '../../lib/settings';
import { canRetryPlayback } from '../../player/errors';
import { createExpoVideoAdapter } from '../../player/expoVideoAdapter';
import { PlayerControls, PlayerErrorView, SkipButton, UpNextCard } from '../../player/PlayerControls';
import { SubtitleOverlay } from '../../player/SubtitleOverlay';
import { TracksSheet } from '../../player/TracksSheet';
import { imageWidthFor } from '../../ui/Artwork';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

const HIDE_CONTROLS_MS = 4000;

/** Browser preview: is the key event's target a control that handles Space / Enter itself? */
function isControl(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown; tagName?: string } | null;
  if (!element?.closest) return false;
  return !!element.closest(
    'button, a[href], input, textarea, select, [role="button"], [role="radio"], [role="switch"], [role="link"]',
  );
}

/**
 * The player: expo-video (AVPlayer / ExoPlayer) driven by app-core's PlaybackController (start, heartbeats,
 * stop, track / quality switches, skip intro / credits, next episode with autoplay countdown). Landscape and
 * full screen on phones, PiP and AirPlay where the device supports them.
 *
 * Route: /watch/{titleId}?episode={episodeId}&t={seconds}&from={path}
 */
export default function WatchScreen() {
  const params = useLocalSearchParams<{ titleId: string; episode?: string; t?: string; from?: string }>();
  const titleId = typeof params.titleId === 'string' ? params.titleId : '';
  const episodeId = typeof params.episode === 'string' && params.episode ? params.episode : null;
  const from = safeFrom(params.from);
  const fromBeginning = params.t === '0';
  const startPositionMs = startPositionFromParam(params.t);

  const api = useApi();
  const { me } = useSession();
  const { settings } = useAppSettings();
  const network = Network.useNetworkState();
  const onCellular = network.type === Network.NetworkStateType.CELLULAR;
  const planMax = me?.entitlements.maxQuality ?? null;
  const [manualQuality, setManualQuality] = useState<Quality | null>(null);
  const limits = streamLimits({ settings, onCellular, planMax, manual: manualQuality });
  const limitsRef = useRef(limits);
  limitsRef.current = limits;
  const title = useTitle(titleId);

  const player = useVideoPlayer(null, (p) => {
    p.allowsExternalPlayback = true;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
  });
  const adapter = useMemo(() => createExpoVideoAdapter(player), [player]);
  const videoRef = useRef<VideoView>(null);

  const { state, controller } = usePlayback({
    adapter,
    capabilities: () => deviceCapabilities(limitsRef.current.maxBitrateKbps),
    visibility: appStateVisibility,
    onEpisodeChange: (episode) => router.setParams({ episode: episode.episodeId, t: undefined }),
  });

  // The profile lost its selection on the server (a PIN was set on it elsewhere): back to "Who's watching?".
  const sessionStore = useSessionStore();
  useEffect(() => {
    if (state.status === 'error' && state.error) leaveProfileOnProfileRequired(sessionStore, state.error);
  }, [state.status, state.error, sessionStore]);

  useEffect(() => {
    if (!titleId) return;
    void controller.start({
      titleId,
      episodeId,
      ...(fromBeginning ? { fromBeginning: true } : startPositionMs != null ? { startPositionMs } : {}),
      ...(limitsRef.current.maxQuality ? { maxQuality: limitsRef.current.maxQuality } : {}),
    });
    // Only a new title / episode starts a new session (autoplay moves `episode` without restarting).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, titleId, episodeId]);

  // Phones play in landscape; tablets keep the orientation the viewer holds them in.
  useEffect(() => {
    if (Platform.OS === 'web' || isTabletDevice()) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
    return () => {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined);
    };
  }, []);

  // ---- controls visibility ----
  const [controlsVisible, setControlsVisible] = useState(true);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [interaction, setInteraction] = useState(0);
  const bump = useCallback(() => {
    setControlsVisible(true);
    setInteraction((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!controlsVisible || state.status !== 'playing' || tracksOpen || scrubMs != null) return;
    const timer = setTimeout(() => setControlsVisible(false), HIDE_CONTROLS_MS);
    return () => clearTimeout(timer);
  }, [controlsVisible, state.status, tracksOpen, scrubMs, interaction]);
  useEffect(() => {
    if (state.status === 'paused' || state.status === 'ended' || state.status === 'error')
      setControlsVisible(true);
  }, [state.status]);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(from ?? routes.home);
  }, [from]);

  // Browser preview: keyboard shortcuts (space / k, arrows, Escape); Tab shows the controls it moves through.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (event: KeyboardEvent) => {
      if (tracksOpen || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Tab') {
        bump();
        return;
      }
      // Space / Enter on a focused control press that control (it must not also toggle playback).
      if ((event.key === ' ' || event.key === 'Enter') && isControl(event.target)) return;
      if (event.key === ' ' || event.key === 'k') {
        event.preventDefault();
        controller.togglePlay();
      } else if (event.key === 'ArrowLeft') controller.seekBy(-10_000);
      else if (event.key === 'ArrowRight') controller.seekBy(10_000);
      else if (event.key === 'Escape') close();
      else return;
      bump();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, close, bump, tracksOpen]);

  const info = state.info;
  const episodeInfo = info?.episode;
  const heading = info?.title.title ?? title.data?.title ?? '';
  const subheading = episodeInfo ? `${episodeInfo.label} · ${episodeInfo.name}` : null;
  const backdropKey = info?.title.backdrop ?? title.data?.images.backdrop ?? null;
  const showBackdrop = state.status === 'starting' || state.status === 'loading' || state.status === 'idle';
  const qualities = selectableQualities(title.data?.availableQualities ?? [], planMax);
  const pipSupported = Platform.OS !== 'web' && isPictureInPictureSupported();
  const isTablet = useWindowDimensions().width >= 900;

  const chooseQuality = (quality: Quality | null) => {
    setManualQuality(quality);
    const next = streamLimits({ settings, onCellular, planMax, manual: quality }).maxQuality ?? planMax;
    if (next) void controller.selectQuality(next);
  };

  const error: PlaybackError | null = state.status === 'error' ? state.error : null;
  const overlayBottom = controlsVisible ? 96 : 32;

  return (
    <View style={styles.screen}>
      <StatusBar hidden animated />
      <NavigationBar hidden />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <VideoView
          ref={videoRef}
          player={player}
          style={styles.video}
          nativeControls={false}
          contentFit="contain"
          allowsPictureInPicture={pipSupported}
          startsPictureInPictureAutomatically={pipSupported}
          playsInline
        />
      </View>
      {showBackdrop && backdropKey ? (
        <Image
          source={{ uri: api.image(backdropKey, imageWidthFor(780)) ?? undefined }}
          style={[StyleSheet.absoluteFill, styles.backdrop]}
          contentFit="cover"
          accessible={false}
        />
      ) : null}

      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => (controlsVisible ? setControlsVisible(false) : bump())}
        accessibilityRole="button"
        accessibilityLabel={controlsVisible ? 'Hide controls' : 'Show controls'}
        // Keyboards (browser preview) use the shortcuts and the controls themselves, not the video surface.
        {...(Platform.OS === 'web' ? { focusable: false } : null)}
      />

      <PlayerControls
        state={state}
        title={heading}
        subtitle={subheading}
        visible={controlsVisible && !error}
        scrubMs={scrubMs}
        onScrub={setScrubMs}
        onSeek={(ms) => {
          controller.seekTo(ms);
          bump();
        }}
        onSeekBy={(delta) => controller.seekBy(delta)}
        onTogglePlay={() => controller.togglePlay()}
        onClose={close}
        onTracks={() => setTracksOpen(true)}
        onNext={() => void controller.playNext()}
        onPip={
          pipSupported ? () => void videoRef.current?.startPictureInPicture().catch(() => undefined) : null
        }
        onInteract={bump}
      />

      {/* Above the controls' scrim (it ignores touches), clear of the seek bar while the controls show. */}
      {!error && !showBackdrop ? (
        <SubtitleOverlay
          adapter={adapter}
          positionMs={state.positionMs}
          bottom={controlsVisible ? 104 : 28}
          large={isTablet}
        />
      ) : null}

      {!error && state.canSkipIntro ? (
        <SkipButton label="Skip intro" bottom={overlayBottom} onPress={() => controller.skipIntro()} />
      ) : null}
      {!error && state.upNext ? (
        <UpNextCard
          state={state}
          bottom={overlayBottom}
          onPlay={() => void controller.playNext()}
          onDismiss={() => controller.cancelAutoplay()}
        />
      ) : !error && state.inCredits && state.nextEpisode && state.status !== 'ended' ? (
        <SkipButton label="Next episode" bottom={overlayBottom} onPress={() => controller.skipCredits()} />
      ) : null}

      {state.autoQuality && !state.switchError && controlsVisible ? (
        <View style={styles.toast} accessibilityLiveRegion="polite">
          <Text variant="caption">{`Lowered to ${state.autoQuality.to} to stop buffering.`}</Text>
        </View>
      ) : null}

      {state.switchError && controlsVisible ? (
        <View style={styles.toast} accessibilityLiveRegion="polite">
          <Text variant="caption">That change couldn’t be applied. Playback continues as before.</Text>
        </View>
      ) : null}

      {error ? (
        <PlayerErrorView
          error={error}
          onRetry={canRetryPlayback(error) ? () => void controller.retry() : null}
          onClose={close}
        />
      ) : null}

      <TracksSheet
        visible={tracksOpen}
        onClose={() => setTracksOpen(false)}
        info={info}
        selectedAudioIndex={state.selectedAudioIndex}
        selectedSubtitleId={state.selectedSubtitleId}
        qualities={qualities}
        manualQuality={manualQuality}
        onAudio={(index) => void controller.selectAudioTrack(index)}
        onSubtitle={(id) => void controller.selectSubtitleTrack(id)}
        onQuality={chooseQuality}
        switching={state.switching}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.black },
  // Explicit size: on the web build the view is a bare <video>, which ignores left/right/top/bottom.
  video: { width: '100%', height: '100%' },
  backdrop: { opacity: 0.35 },
  toast: {
    position: 'absolute',
    top: 72,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(17,22,36,0.94)',
  },
});
