import { Pressable, StyleSheet, type PressableStateCallbackType } from 'react-native';
import { Text } from './Text';
import { colors, radii } from './theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress(): void;
  accessibilityHint?: string;
  /** `tab` inside a `tablist` (sections, Episodes / More like this); `button` for filters and suggestions. */
  role?: 'button' | 'tab';
}

/** Filter / segment chip (Home filters, New & Hot sections, search suggestions). */
export function Chip({ label, selected = false, onPress, accessibilityHint, role = 'button' }: ChipProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ selected }}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={(state) => {
        const { pressed, focused } = state as WebPressState;
        return [
          styles.chip,
          selected && styles.selected,
          pressed && styles.pressed,
          focused && styles.focused,
        ];
      }}
    >
      <Text variant="label" style={{ color: selected ? colors.onHighlight : colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: colors.text, borderColor: colors.text },
  pressed: { opacity: 0.8 },
  focused: { borderColor: colors.focusRing, borderWidth: 2 },
});
