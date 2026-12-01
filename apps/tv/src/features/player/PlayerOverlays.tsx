import { formatQuality, type PlaybackError, type PlaybackSnapshot, type UpNext } from '@viaucloudy/app-core';
import type { Quality } from '@viaucloudy/contracts';
import { ArrowLeft, Check, Play, RefreshCw, RotateCcw, X } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { languageName } from '../../lib/format';
import { comingSoonMessage } from '../../player/errors';
import { Focusable } from '../../tv/Focusable';
import { TVFocusGuideView } from '../../tv/primitives';
import { Artwork } from '../../ui/Artwork';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';

export type MenuKind = 'tracks' | 'quality';

/** Audio & subtitles, or quality: a side panel; choices go through POST /playback/{id}/switch. */
export function TrackMenu({
  kind,
  state,
  qualities,
  onAudio,
  onSubtitle,
  onQuality,
  onClose,
}: {
  kind: MenuKind;
  state: PlaybackSnapshot;
  /** Qualities to offer, best first (player/quality.ts). */
  qualities: Quality[];
  onAudio: (index: number) => void;
  onSubtitle: (id: string | null) => void;
  onQuality: (quality: Quality) => void;
  onClose: () => void;
}) {
  const info = state.info;
  if (!info) return null;
  if (kind === 'quality') {
    const chosen = state.request?.maxQuality && qualities.includes(state.request.maxQuality) ? state.request.maxQuality : qualities[0];
    return (
      <Dialog onClose={onClose} placement="right" testID="quality-menu">
        <Text variant="heading">Quality</Text>
        <Text variant="body" tone="muted" style={{ marginTop: u(8), marginBottom: u(24) }}>
          {`Playing in ${formatQuality(info.quality, 'long')}. Lower it if the picture keeps stopping to load.`}
        </Text>
        <ScrollView>
          {qualities.map((quality, index) => (
            <MenuOption
              key={quality}
              label={formatQuality(quality, 'long')}
              detail={index === 0 ? 'Best available' : undefined}
              selected={chosen === quality}
              preferred={chosen === quality}
              onPress={() => onQuality(quality)}
            />
          ))}
        </ScrollView>
      </Dialog>
    );
  }
  const subtitleId = state.selectedSubtitleId;
  return (
    <Dialog onClose={onClose} placement="right" testID="tracks-menu">
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text variant="heading">Audio</Text>
        <View style={styles.group}>
          {info.audioTracks.length === 0 ? (
            <Text variant="body" tone="muted">
              Original audio
            </Text>
          ) : (
            info.audioTracks.map((track) => (
              <MenuOption
                key={track.index}
                label={track.label || languageName(track.language)}
                // The server's label already names the language and layout; add the details only without one.
                detail={track.label ? undefined : [track.channels ? channelLabel(track.channels) : null, track.codec?.toUpperCase() ?? null].filter(Boolean).join(' · ') || undefined}
                selected={state.selectedAudioIndex === track.index}
                preferred={state.selectedAudioIndex === track.index}
                onPress={() => onAudio(track.index)}
              />
            ))
          )}
        </View>
        <Text variant="heading" style={{ marginTop: u(36) }}>
          Subtitles
        </Text>
        <View style={styles.group}>
          <MenuOption label="Off" selected={subtitleId === null} onPress={() => onSubtitle(null)} preferred={info.audioTracks.length === 0 && subtitleId === null} />
          {info.subtitleTracks.map((track) => (
            <MenuOption
              key={track.id}
              label={track.label || languageName(track.language)}
              detail={[track.isForced ? 'Forced' : null, track.isHearingImpaired ? 'SDH' : null].filter(Boolean).join(' · ') || undefined}
              selected={subtitleId === track.id}
              onPress={() => onSubtitle(track.id)}
            />
          ))}
        </View>
      </ScrollView>
    </Dialog>
  );
}

function channelLabel(channels: number): string {
  if (channels >= 8) return '7.1';
  if (channels >= 6) return '5.1';
  if (channels === 2) return 'Stereo';
  if (channels === 1) return 'Mono';
  return `${channels} ch`;
}

/** One choice in a side-panel menu (tracks, quality, seasons). */
export function MenuOption({
  label,
  detail,
  selected,
  preferred,
  onPress,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  preferred?: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      onPress={onPress}
      hasTVPreferredFocus={preferred}
      focusScale={1.02}
      radius={u(14)}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      contentStyle={({ focused }) => [styles.option, { backgroundColor: focused ? colors.text : 'transparent' }]}
    >
      {({ focused }) => (
        <>
          <View style={{ width: u(36) }}>{selected ? <Icon icon={Check} size={32} color={focused ? colors.onLight : colors.primary} /> : null}</View>
          <View style={{ flex: 1 }}>
            <Text variant="title" tone={focused ? 'onLight' : 'default'} weight={selected ? 'bold' : 'medium'} numberOfLines={1}>
              {label}
            </Text>
            {detail ? (
              <Text variant="caption" tone={focused ? 'onLight' : 'muted'} numberOfLines={1}>
                {detail}
              </Text>
            ) : null}
          </View>
        </>
      )}
    </Focusable>
  );
}

/** "Next episode in 8": the next episode's still with Play now / Watch credits. */
export function UpNextCard({ upNext, onPlay, onDismiss }: { upNext: UpNext; onPlay: () => void; onDismiss: () => void }) {
  const seconds = upNext.countdownMs != null ? Math.max(1, Math.ceil(upNext.countdownMs / 1000)) : null;
  const episode = upNext.episode;
  return (
    <View style={styles.upNext} testID="up-next">
      <View style={styles.upNextStill}>
        <Artwork imageKey={episode.still} width={500} style={StyleSheet.absoluteFill} fallbackLabel={episode.label} />
      </View>
      <View style={{ flex: 1, gap: u(6) }}>
        <Text variant="caption" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: u(1.5) }}>
          {seconds != null ? `Next episode in ${seconds}` : 'Next episode'}
        </Text>
        <Text variant="title" weight="bold" numberOfLines={2}>
          {`${episode.label} · ${episode.name}`}
        </Text>
        <TVFocusGuideView autoFocus style={styles.upNextActions}>
          <Button label="Play now" icon={Play} variant="primary" hasTVPreferredFocus onPress={onPlay} testID="up-next-play" />
          <Button label="Watch credits" icon={X} variant="ghost" onPress={onDismiss} />
        </TVFocusGuideView>
      </View>
    </View>
  );
}

/** Copy for the viewer per error code (TV wording: no "choose a plan" call to action). */
export function playbackErrorCopy(error: PlaybackError): { title: string; message: string } {
  const comingSoon = comingSoonMessage(error);
  if (comingSoon) return { title: 'Coming soon', message: comingSoon };
  switch (error.code) {
    case 'stream_limit_reached': {
      const others = error.streamLimit?.activeSessions ?? [];
      const who = others
        .slice(0, 3)
        .map((session) => `${session.profileName}${session.deviceName ? ` on ${session.deviceName}` : ''}`)
        .join(', ');
      return {
        title: 'Too many screens in use',
        message: who
          ? `Your plan allows ${error.streamLimit?.maxStreams ?? others.length} at a time. Watching now: ${who}. Stop one of them to watch here.`
          : error.message,
      };
    }
    case 'subscription_required':
      return { title: 'Your membership isn’t active', message: 'Once your membership is active again you can keep watching.' };
    case 'unsupported_media':
      return { title: 'Can’t play this here', message: 'This video can’t be played on this device. The server may need transcoding enabled.' };
    case 'network':
      return { title: 'Connection lost', message: error.message };
    case 'stream_ended':
      return { title: 'Playback stopped', message: error.message };
    default:
      return { title: 'Playback problem', message: error.message };
  }
}

export function PlaybackErrorView({ error, onRetry, onBack }: { error: PlaybackError; onRetry?: () => void; onBack: () => void }) {
  const copy = playbackErrorCopy(error);
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.scrim }]} testID="playback-error">
      <Text variant="display" align="center">
        {copy.title}
      </Text>
      <Text variant="bodyLarge" tone="muted" align="center" style={{ marginTop: u(16), maxWidth: u(1100) }}>
        {copy.message}
      </Text>
      <TVFocusGuideView autoFocus style={styles.actions}>
        {onRetry ? <Button label="Try again" icon={RefreshCw} variant="primary" size="lg" hasTVPreferredFocus onPress={onRetry} /> : null}
        <Button label="Back" icon={ArrowLeft} size="lg" hasTVPreferredFocus={!onRetry} onPress={onBack} />
      </TVFocusGuideView>
    </View>
  );
}

export function EndedView({ title, onReplay, onBack }: { title: string; onReplay: () => void; onBack: () => void }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.scrim }]} testID="playback-ended">
      <Text variant="display" align="center" numberOfLines={2}>
        {title}
      </Text>
      <TVFocusGuideView autoFocus style={styles.actions}>
        <Button label="Back to details" icon={ArrowLeft} variant="primary" size="lg" hasTVPreferredFocus onPress={onBack} />
        <Button label="Watch again" icon={RotateCcw} size="lg" onPress={onReplay} />
      </TVFocusGuideView>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: u(16), gap: u(6) },
  option: { flexDirection: 'row', alignItems: 'center', gap: u(16), paddingHorizontal: u(20), paddingVertical: u(14), borderRadius: u(14) },
  upNext: {
    position: 'absolute',
    right: safe.x,
    bottom: safe.y + u(24),
    width: u(880),
    flexDirection: 'row',
    gap: u(28),
    padding: u(24),
    borderRadius: u(24),
    backgroundColor: 'rgba(17,22,36,0.94)',
    borderWidth: u(2),
    borderColor: colors.borderStrong,
  },
  upNextStill: { width: u(320), height: u(180), borderRadius: u(14), overflow: 'hidden', backgroundColor: colors.surfaceElevated },
  upNextActions: { flexDirection: 'row', gap: u(16), marginTop: u(14) },
  center: { alignItems: 'center', justifyContent: 'center', padding: u(96) },
  actions: { flexDirection: 'row', gap: u(24), marginTop: u(48) },
});
