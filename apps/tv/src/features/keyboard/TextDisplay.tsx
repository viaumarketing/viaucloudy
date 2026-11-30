import type { LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { maskPassword } from '../../lib/format';
import { Focusable } from '../../tv/Focusable';
import { Icon } from '../../ui/Icon';
import { Text } from '../../ui/Text';
import { colors, u } from '../../ui/theme';

export interface TextDisplayProps {
  label: string;
  value: string;
  placeholder?: string;
  /** The field the on-screen keyboard types into (shows the caret). */
  active?: boolean;
  secure?: boolean;
  /** Reveal the password (secure fields). */
  revealed?: boolean;
  icon?: LucideIcon;
  /** Make it the keyboard's target. */
  onPress?: () => void;
  error?: boolean;
  width?: number;
  testID?: string;
}

/** A read-only text box fed by the on-screen keyboard; selecting it makes it the keyboard's target. */
export function TextDisplay({
  label,
  value,
  placeholder,
  active,
  secure,
  revealed,
  icon,
  onPress,
  error,
  width = 760,
  testID,
}: TextDisplayProps) {
  const caret = useBlink(Boolean(active));
  const shown = secure && !revealed ? maskPassword(value) : value;
  return (
    <Focusable
      onPress={onPress}
      focusScale={1.02}
      radius={u(14)}
      accessibilityLabel={`${label}${value ? `, ${secure && !revealed ? `${value.length} characters` : value}` : ', empty'}`}
      accessibilityHint="Select to type with the on-screen keyboard"
      testID={testID}
      contentStyle={({ focused }) => [
        styles.box,
        {
          width: u(width),
          borderColor: error ? colors.danger : active ? colors.primary : focused ? colors.borderStrong : colors.border,
          backgroundColor: focused ? colors.surfaceHover : colors.surface,
        },
      ]}
    >
      <Text variant="caption" tone="muted" style={styles.label}>
        {label}
      </Text>
      <View style={styles.valueRow}>
        {icon ? <Icon icon={icon} size={30} color={colors.textSubtle} /> : null}
        <Text variant="bodyLarge" tone={shown ? 'default' : 'subtle'} numberOfLines={1} style={styles.value}>
          {shown || (active ? '' : placeholder ?? '')}
          {active ? <Text variant="bodyLarge" tone="primary" style={{ opacity: caret ? 1 : 0 }}>|</Text> : null}
        </Text>
      </View>
    </Focusable>
  );
}

function useBlink(enabled: boolean): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setOn((value) => !value), 530);
    return () => clearInterval(timer);
  }, [enabled]);
  return on;
}

const styles = StyleSheet.create({
  box: {
    borderWidth: u(3),
    paddingHorizontal: u(28),
    paddingVertical: u(14),
    gap: u(4),
  },
  label: {
    textTransform: 'uppercase',
    letterSpacing: u(1.5),
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(14),
    minHeight: u(46),
  },
  value: {
    flexShrink: 1,
  },
});
