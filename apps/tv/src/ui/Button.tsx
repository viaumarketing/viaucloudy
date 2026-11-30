import type { LucideIcon } from 'lucide-react-native';
import type { Ref } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';
import { Focusable } from '../tv/Focusable';
import { Icon } from './Icon';
import { Text } from './Text';
import { colors, u } from './theme';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  onLongPress?: () => void;
  onFocus?: () => void;
  icon?: LucideIcon;
  variant?: ButtonVariant;
  size?: 'md' | 'lg';
  /** Icon-only round button (label becomes the accessible name). */
  iconOnly?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** false: skipped by the focus engine (e.g. hidden). */
  focusable?: boolean;
  /** Small progress bar under the label (Resume). */
  progress?: number | null;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  selected?: boolean;
  testID?: string;
  ref?: Ref<ViewInstance>;
}

/**
 * 10-foot buttons. Unfocused they sit quietly on the background (primary: brand fill; secondary: glass);
 * focused they turn white with dark text — the strongest possible "you are here" on a TV across the room —
 * plus the focus ring and a slight lift.
 */
export function Button({
  label,
  onPress,
  onLongPress,
  onFocus,
  icon,
  variant = 'secondary',
  size = 'md',
  iconOnly,
  busy,
  disabled,
  focusable,
  progress,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  style,
  accessibilityHint,
  selected,
  testID,
  ref,
}: ButtonProps) {
  const height = size === 'lg' ? 84 : 68;
  return (
    <Focusable
      ref={ref}
      onPress={busy ? undefined : onPress}
      onLongPress={onLongPress}
      onFocus={onFocus}
      disabled={disabled}
      focusable={focusable}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      focusScale={1.05}
      radius={u(iconOnly ? height / 2 : 14)}
      style={style}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: busy || undefined, selected: selected || undefined }}
      testID={testID}
      contentStyle={({ focused }) => [
        styles.base,
        {
          height: u(height),
          minWidth: u(iconOnly ? height : 160),
          paddingHorizontal: u(iconOnly ? 0 : size === 'lg' ? 40 : 32),
          borderRadius: u(iconOnly ? height / 2 : 14),
          backgroundColor: focused ? colors.text : background(variant, selected),
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      {({ focused }) => {
        const tone = focused ? 'onLight' : 'default';
        const iconColor = focused ? colors.onLight : variant === 'ghost' ? colors.textMuted : colors.text;
        return (
          <>
            <View style={styles.row}>
              {busy ? (
                <ActivityIndicator color={iconColor} size="small" />
              ) : icon ? (
                <Icon icon={icon} size={size === 'lg' ? 38 : 32} color={iconColor} />
              ) : null}
              {iconOnly ? null : (
                <Text variant="label" tone={tone} weight="semibold" numberOfLines={1} style={{ fontSize: u(size === 'lg' ? 30 : 26) }}>
                  {label}
                </Text>
              )}
            </View>
            {progress != null && progress > 0 ? (
              <View style={[styles.track, { backgroundColor: focused ? 'rgba(7,9,15,0.2)' : colors.progressTrack }]}>
                <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, progress * 100))}%` }]} />
              </View>
            ) : null}
          </>
        );
      }}
    </Focusable>
  );
}

function background(variant: ButtonVariant, selected?: boolean): string {
  if (selected) return colors.primaryFill;
  switch (variant) {
    case 'primary':
      return colors.primaryFill;
    case 'danger':
      return colors.dangerFill;
    case 'ghost':
      return 'transparent';
    default:
      return 'rgba(255, 255, 255, 0.12)';
  }
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(14),
  },
  track: {
    position: 'absolute',
    left: u(20),
    right: u(20),
    bottom: u(10),
    height: u(5),
    borderRadius: u(3),
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
});
