import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { Text } from './Text';
import { colors, radii } from './theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

export interface ListRowProps {
  title: string;
  subtitle?: string | null;
  icon?: LucideIcon;
  /** Right side: a value, a switch … Defaults to a chevron when `onPress` is set. */
  trailing?: ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  accessibilityHint?: string;
  /** Overrides the role (e.g. `switch` rows announce themselves through the switch). */
  accessibilityRole?: 'button' | 'link' | 'none';
  /** An option of a single choice (quality, season): the row is a radio button, checked when `true`. */
  checked?: boolean;
}

/** A settings / navigation row (≥ 56 pt). */
export function ListRow({
  title,
  subtitle,
  icon: Icon,
  trailing,
  onPress,
  destructive,
  accessibilityHint,
  accessibilityRole,
  checked,
}: ListRowProps) {
  const tint = destructive ? colors.danger : colors.text;
  const content = (
    <>
      {Icon ? (
        <View style={styles.icon}>
          <Icon size={20} color={destructive ? colors.danger : colors.textMuted} strokeWidth={2} />
        </View>
      ) : null}
      <View style={styles.text}>
        <Text variant="bodyStrong" style={{ color: tint }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ?? (onPress ? <ChevronRight size={20} color={colors.textSubtle} /> : null)}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable
      accessibilityRole={checked !== undefined ? 'radio' : (accessibilityRole ?? 'button')}
      accessibilityState={checked !== undefined ? { checked } : undefined}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={(state) => {
        const { pressed, focused } = state as WebPressState;
        return [styles.row, pressed && styles.pressed, focused && styles.focused];
      }}
    >
      {content}
    </Pressable>
  );
}

/** Group of rows on a raised surface, with an optional heading. */
export function ListSection({
  title,
  children,
  footer,
}: {
  title?: string;
  children: ReactNode;
  footer?: string;
}) {
  return (
    <View style={styles.section}>
      {title ? (
        <Text variant="overline" tone="subtle" style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      <View style={styles.card}>{children}</View>
      {footer ? (
        <Text variant="caption" tone="subtle" style={styles.footer}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionTitle: { paddingHorizontal: 4 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  footer: { paddingHorizontal: 4 },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.surfaceHover },
  focused: { backgroundColor: colors.surfaceHover, borderColor: colors.focusRing, borderWidth: 2 },
  icon: { width: 28, alignItems: 'center' },
  text: { flex: 1, gap: 2 },
});
