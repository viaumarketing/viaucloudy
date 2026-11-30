import { formatQuality } from '@viaucloudy/app-core';
import type { PlaybackInfo, Quality } from '@viaucloudy/contracts';
import { Check } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/Text';
import { colors, radii } from '../ui/theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

export interface TracksSheetProps {
  visible: boolean;
  onClose(): void;
  info: PlaybackInfo | null;
  selectedAudioIndex: number | null;
  selectedSubtitleId: string | null;
  qualities: Quality[];
  /** The viewer's manual pick; null = automatic. */
  manualQuality: Quality | null;
  onAudio(index: number): void;
  onSubtitle(id: string | null): void;
  onQuality(quality: Quality | null): void;
  switching: boolean;
}

function Option({
  label,
  detail,
  selected,
  onPress,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={(state) => {
        const { pressed, focused } = state as WebPressState;
        return [
          styles.option,
          selected && styles.optionSelected,
          pressed && styles.pressed,
          focused && styles.focused,
        ];
      }}
    >
      <View style={styles.check}>{selected ? <Check size={18} color={colors.primary} /> : null}</View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" style={{ color: selected ? colors.text : colors.textMuted }}>
          {label}
        </Text>
        {detail ? (
          <Text variant="caption" tone="subtle">
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={title}>
      <Text variant="overline" tone="subtle" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

/** Audio, subtitles and quality — every change goes through the server's switch endpoint. */
export function TracksSheet({
  visible,
  onClose,
  info,
  selectedAudioIndex,
  selectedSubtitleId,
  qualities,
  manualQuality,
  onAudio,
  onSubtitle,
  onQuality,
  switching,
}: TracksSheetProps) {
  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <Sheet
      visible={visible}
      title={switching ? 'Switching…' : 'Audio, subtitles & quality'}
      onClose={onClose}
      maxWidth={640}
    >
      {info ? (
        <View style={{ gap: 20 }}>
          {info.audioTracks.length > 1 ? (
            <Group title="Audio">
              {info.audioTracks.map((track) => (
                <Option
                  key={track.index}
                  label={track.label}
                  selected={track.index === selectedAudioIndex}
                  onPress={pick(() => onAudio(track.index))}
                />
              ))}
            </Group>
          ) : null}
          <Group title="Subtitles">
            <Option
              label="Off"
              selected={selectedSubtitleId == null}
              onPress={pick(() => onSubtitle(null))}
            />
            {info.subtitleTracks.map((track) => (
              <Option
                key={track.id}
                label={track.label}
                detail={
                  [
                    track.isHearingImpaired ? 'For the deaf and hard of hearing' : null,
                    track.isForced ? 'Forced' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined
                }
                selected={track.id === selectedSubtitleId}
                onPress={pick(() => onSubtitle(track.id))}
              />
            ))}
          </Group>
          {qualities.length > 1 ? (
            <Group title="Quality">
              <Option
                label="Automatic"
                detail={`Now playing in ${formatQuality(info.quality, 'long')}`}
                selected={manualQuality == null}
                onPress={pick(() => onQuality(null))}
              />
              {qualities.map((quality) => (
                <Option
                  key={quality}
                  label={formatQuality(quality, 'long')}
                  selected={manualQuality === quality}
                  onPress={pick(() => onQuality(quality))}
                />
              ))}
            </Group>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: 4 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 8,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  optionSelected: { backgroundColor: colors.surfaceElevated },
  pressed: { opacity: 0.75 },
  focused: { borderColor: colors.focusRing },
  check: { width: 22, alignItems: 'center' },
});
