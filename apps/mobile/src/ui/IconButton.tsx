import type { LucideIcon } from 'lucide-react-native';
import {
  Pressable,
  StyleSheet,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, HIT } from './theme';

export interface IconButtonProps extends Omit<PressableProps, 'style' | 'children'> {
  icon: LucideIcon;
  /** Required: the button has no visible text. */
  label: string;
  size?: number;
  color?: string;
  /** `plain` = no background (over artwork use `filled`). */
  appearance?: 'plain' | 'filled' | 'outline';
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  fill?: string;
}

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

/** A 44 pt round icon button with an accessible name. */
export function IconButton({
  icon: Icon,
  label,
  size = 22,
  color = colors.text,
  appearance = 'plain',
  selected,
  style,
  fill,
  disabled,
  ...rest
}: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      hitSlop={4}
      disabled={disabled}
      {...rest}
      style={(state) => {
        const { pressed, focused, hovered } = state as WebPressState;
        return [
          styles.base,
          appearance === 'filled' && styles.filled,
          appearance === 'outline' && styles.outline,
          selected && styles.selected,
          (pressed || hovered) && styles.pressed,
          focused && styles.focused,
          disabled && styles.disabled,
          style,
        ];
      }}
    >
      <Icon size={size} color={color} strokeWidth={2} fill={fill ?? 'none'} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: HIT,
    height: HIT,
    borderRadius: HIT / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  filled: { backgroundColor: 'rgba(7,9,15,0.6)' },
  outline: { borderColor: 'rgba(255,255,255,0.4)', borderWidth: 1.5 },
  selected: { backgroundColor: 'rgba(76,141,255,0.22)', borderColor: colors.primary },
  pressed: { opacity: 0.75 },
  focused: { borderColor: colors.focusRing },
  disabled: { opacity: 0.4 },
});
