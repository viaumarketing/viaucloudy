import {
  DEFAULT_AUTOPLAY_COUNTDOWN_MS,
  formatPlaybackTime,
  formatRemainingTime,
  useApi,
  type PlaybackError,
  type PlaybackSnapshot,
} from '@vyntrix/app-core';
import { Image } from 'expo-image';
import { VideoAirPlayButton } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ChevronDown,
  Languages,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward,
  X,
} from 'lucide-react-native';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { imageWidthFor } from '../ui/Artwork';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Text } from '../ui/Text';
import { colors, fonts, radii } from '../ui/theme';
import { comingSoonMessage } from './errors';
import { Scrubber } from './Scrubber';

export interface ControlsProps {
  state: PlaybackSnapshot;
  title: string;
  subtitle: string | null;
  visible: boolean;
  scrubMs: number | null;
  onScrub(ms: number | null): void;
  onSeek(ms: number): void;
  onSeekBy(deltaMs: number): void;
  onTogglePlay(): void;
  onClose(): void;
  onTracks(): void;
  onNext(): void;
  onPip: (() => void) | null;
  /** Any interaction keeps the controls visible a little longer. */
  onInteract(): void;
}

const BUSY = new Set(['starting', 'loading', 'buffering']);

/** The overlay over the video: top bar, centre transport, seek bar and the bottom actions. */
export function PlayerControls(props: ControlsProps) {
  const { state, title, subtitle, visible, scrubMs, onInteract } = props;
  const insets = useSafeAreaInsets();
  const busy = BUSY.has(state.status);
  const paused = state.status === 'paused' || state.status === 'ended';
  const position = scrubMs ?? state.positionMs;
  const tap = (fn: () => void) => () => {
    onInteract();
    fn();
  };
  const markers = [
    state.info?.markers.introStartMs != null && state.info.markers.introEndMs != null
      ? { startMs: state.info.markers.introStartMs, endMs: state.info.markers.introEndMs }
      : null,
  ].filter((m): m is { startMs: number; endMs: number } => m !== null);

  return (
    <View
      style={[StyleSheet.absoluteFill, { opacity: visible ? 1 : 0 }]}
      pointerEvents={visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
    >
      <LinearGradient
        colors={['rgba(0,0,0,0.75)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.85)']}
        locations={[0, 0.3, 0.6, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View
        style={[
          styles.top,
          {
            paddingTop: Math.max(insets.top, 8),
            paddingLeft: Math.max(insets.left, 8),
            paddingRight: Math.max(insets.right, 8),
          },
        ]}
      >
        <IconButton
          icon={Platform.OS === 'web' ? X : ChevronDown}
          label="Close player"
          size={28}
          onPress={props.onClose}
        />
        <View style={styles.titleBox}>
          <Text variant="bodyStrong" numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {Platform.OS === 'ios' ? (
          // The native route picker is accessible itself ("AirPlay"); a wrapper must not hide it.
          <View style={styles.airplay}>
            <VideoAirPlayButton tint={colors.text} activeTint={colors.primary} style={styles.airplayButton} />
          </View>
        ) : null}
        {props.onPip ? (
          <IconButton icon={PictureInPicture2} label="Picture in picture" onPress={tap(props.onPip)} />
        ) : null}
        <IconButton
          icon={Languages}
          label="Audio, subtitles and quality"
          disabled={!state.info}
          onPress={tap(props.onTracks)}
        />
      </View>

      <View style={styles.center} pointerEvents="box-none">
        <IconButton
          icon={RotateCcw}
          label="Back 10 seconds"
          size={30}
          disabled={!state.info}
          onPress={tap(() => props.onSeekBy(-10_000))}
        />
        <View style={styles.playSlot}>
          {busy ? (
            <ActivityIndicator size="large" color={colors.text} accessibilityLabel="Loading" />
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={paused ? 'Play' : 'Pause'}
              onPress={tap(props.onTogglePlay)}
              style={({ pressed }) => [styles.playButton, pressed && { opacity: 0.8 }]}
            >
              {paused ? (
                <Play size={40} color={colors.text} fill={colors.text} style={{ marginLeft: 4 }} />
              ) : (
                <Pause size={40} color={colors.text} fill={colors.text} />
              )}
            </Pressable>
          )}
        </View>
        <IconButton
          icon={RotateCw}
          label="Forward 10 seconds"
          size={30}
          disabled={!state.info}
          onPress={tap(() => props.onSeekBy(10_000))}
        />
      </View>

      <View
        style={[
          styles.bottom,
          {
            paddingBottom: Math.max(insets.bottom, 12),
            paddingLeft: Math.max(insets.left, 16),
            paddingRight: Math.max(insets.right, 16),
          },
        ]}
      >
        <View style={styles.timeRow}>
          <Text variant="caption" style={styles.time}>
            {formatPlaybackTime(position, { withHours: state.durationMs >= 3_600_000 })}
          </Text>
          <View style={{ flex: 1 }}>
            <Scrubber
              positionMs={state.positionMs}
              durationMs={state.durationMs}
              markers={markers}
              disabled={!state.info || state.durationMs <= 0}
              onScrub={(ms) => {
                onInteract();
                props.onScrub(ms);
              }}
              onSeek={props.onSeek}
            />
          </View>
          <Text variant="caption" style={styles.time}>
            {state.durationMs > 0 ? formatRemainingTime(position, state.durationMs) : '--:--'}
          </Text>
        </View>
        {state.nextEpisode ? (
          <View style={styles.bottomActions}>
            <Button
              label="Next episode"
              icon={SkipForward}
              variant="ghost"
              size="sm"
              accessibilityLabel={`Next episode: ${state.nextEpisode.label} ${state.nextEpisode.name}`}
              onPress={tap(props.onNext)}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** "Skip intro" / "Next episode" pill, shown even while the controls are hidden. */
export function SkipButton({ label, onPress, bottom }: { label: string; onPress(): void; bottom: number }) {
  return (
    <View style={[styles.skip, { bottom }]} pointerEvents="box-none">
      <Button label={label} variant="light" icon={SkipForward} onPress={onPress} />
    </View>
  );
}

/** Up next: the next episode with the autoplay countdown (null countdown = autoplay off). */
export function UpNextCard({
  state,
  onPlay,
  onDismiss,
  bottom,
}: {
  state: PlaybackSnapshot;
  onPlay(): void;
  onDismiss(): void;
  bottom: number;
}) {
  const api = useApi();
  const upNext = state.upNext;
  if (!upNext) return null;
  const { episode, countdownMs } = upNext;
  const seconds = countdownMs != null ? Math.max(0, Math.ceil(countdownMs / 1000)) : null;
  const still = episode.still ? api.image(episode.still, imageWidthFor(140)) : null;
  return (
    <View style={[styles.upNext, { bottom }]} accessibilityLiveRegion="polite">
      <View style={styles.upNextRow}>
        <View style={styles.upNextStill}>
          {still ? (
            <Image
              source={{ uri: still }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              accessible={false}
            />
          ) : null}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="overline" tone="subtle">
            {seconds != null ? `Next episode in ${seconds}` : 'Next episode'}
          </Text>
          <Text variant="bodyStrong" numberOfLines={2}>
            {episode.label} · {episode.name}
          </Text>
        </View>
      </View>
      {seconds != null && countdownMs != null ? (
        <View style={styles.countdownTrack}>
          <View
            style={[
              styles.countdownFill,
              { width: `${Math.min(100, (countdownMs / DEFAULT_AUTOPLAY_COUNTDOWN_MS) * 100)}%` },
            ]}
          />
        </View>
      ) : null}
      <View style={styles.upNextActions}>
        <Button label="Play now" icon={Play} variant="light" size="sm" onPress={onPlay} />
        {state.status !== 'ended' ? (
          <Button label="Watch credits" variant="secondary" size="sm" onPress={onDismiss} />
        ) : null}
      </View>
    </View>
  );
}

const STOP_COPY: Record<string, string> = {
  subscription_required: 'Your account doesn’t have access right now. Ask the server owner.',
};

/** Full-screen error with what to do next. */
export function PlayerErrorView({
  error,
  onRetry,
  onClose,
}: {
  error: PlaybackError;
  onRetry: (() => void) | null;
  onClose(): void;
}) {
  const sessions = error.streamLimit?.activeSessions ?? [];
  const comingSoon = comingSoonMessage(error);
  return (
    <View style={styles.error} accessibilityRole="alert">
      <Text variant="title" align="center">
        {comingSoon
          ? 'Coming soon'
          : error.code === 'stream_limit_reached'
            ? 'Too many screens in use'
            : 'Playback stopped'}
      </Text>
      <Text tone="muted" align="center" style={{ maxWidth: 460 }}>
        {comingSoon ?? STOP_COPY[error.code] ?? error.message}
      </Text>
      {sessions.length ? (
        <View style={styles.sessions}>
          {sessions.map((s, i) => (
            <Text key={i} variant="caption" tone="muted">
              • {s.profileName} is watching {s.titleName}
              {s.deviceName ? ` on ${s.deviceName}` : ''}
            </Text>
          ))}
        </View>
      ) : null}
      <View style={styles.errorActions}>
        {onRetry ? <Button label="Try again" icon={RefreshCw} variant="light" onPress={onRetry} /> : null}
        <Button label="Close" variant="secondary" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  titleBox: { flex: 1, paddingHorizontal: 6 },
  airplay: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  airplayButton: { width: 28, height: 28 },
  center: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 40,
  },
  playSlot: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center' },
  playButton: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 2 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  time: {
    color: colors.text,
    fontFamily: fonts.semibold,
    minWidth: 48,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  bottomActions: { flexDirection: 'row', justifyContent: 'flex-end' },
  skip: { position: 'absolute', right: 24 },
  upNext: {
    position: 'absolute',
    right: 24,
    width: 320,
    maxWidth: '80%',
    padding: 14,
    gap: 10,
    borderRadius: radii.lg,
    backgroundColor: 'rgba(17,22,36,0.94)',
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  upNextRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  upNextStill: {
    width: 96,
    aspectRatio: 16 / 9,
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.surfaceElevated,
  },
  countdownTrack: { height: 3, borderRadius: 2, backgroundColor: colors.progressTrack, overflow: 'hidden' },
  countdownFill: { height: '100%', backgroundColor: colors.primary },
  upNextActions: { flexDirection: 'row', gap: 8 },
  error: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 32,
    backgroundColor: 'rgba(0,0,0,0.85)',
  },
  sessions: { gap: 4, alignItems: 'flex-start' },
  errorActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
});
