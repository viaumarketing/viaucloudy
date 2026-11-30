import { LinearGradient } from 'expo-linear-gradient';
import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Text } from './Text';
import { brandFillGradient, colors, fonts, HIT, radii } from './theme';

export type ButtonVariant = 'primary' | 'light' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  label: string;
  variant?: ButtonVariant;
  size?: 'md' | 'lg' | 'sm';
  icon?: LucideIcon;
  loading?: boolean;
  /** Stretch to the container width. */
  block?: boolean;
  style?: StyleProp<ViewStyle>;
  trailing?: ReactNode;
}

/** react-native-web adds `focused` / `hovered` to the state of a Pressable (keyboard focus ring). */
type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

const FOREGROUND: Record<ButtonVariant, string> = {
  primary: colors.onPrimary,
  light: colors.onHighlight,
  secondary: colors.text,
  ghost: colors.text,
  danger: colors.onDanger,
};

const HEIGHT = { sm: 36, md: HIT + 4, lg: 52 } as const;

/** Buttons: `primary` (brand fill), `light` (Play), `secondary`, `ghost`, `danger`. */
export function Button({
  label,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  loading = false,
  block = false,
  disabled,
  style,
  trailing,
  ...rest
}: ButtonProps) {
  const fg = FOREGROUND[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: loading }}
      disabled={inactive}
      hitSlop={size === 'sm' ? 6 : 0}
      {...rest}
      style={(state) => {
        const { pressed, focused, hovered } = state as WebPressState;
        return [
          styles.base,
          { minHeight: HEIGHT[size], paddingHorizontal: size === 'sm' ? 14 : 20 },
          variant === 'light' && styles.light,
          variant === 'secondary' && styles.secondary,
          variant === 'danger' && styles.danger,
          variant === 'ghost' && styles.ghost,
          block && styles.block,
          (hovered || pressed) && styles.pressed,
          focused && styles.focused,
          inactive && styles.disabled,
          style,
        ];
      }}
    >
      {variant === 'primary' ? (
        <LinearGradient
          colors={[...brandFillGradient]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: radii.md }]}
        />
      ) : null}
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator size="small" color={fg} />
        ) : Icon ? (
          <Icon size={size === 'sm' ? 16 : 20} color={fg} strokeWidth={2.25} />
        ) : null}
        <Text
          variant="label"
          numberOfLines={1}
          style={[{ color: fg, fontFamily: fonts.bold }, size === 'lg' && { fontSize: 16 }]}
        >
          {label}
        </Text>
        {trailing}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  light: { backgroundColor: colors.text },
  secondary: { backgroundColor: 'rgba(255,255,255,0.14)' },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerFill },
  block: { alignSelf: 'stretch' },
  pressed: { opacity: 0.82 },
  focused: { borderColor: colors.focusRing },
  disabled: { opacity: 0.5 },
});
