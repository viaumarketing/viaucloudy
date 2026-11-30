import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Focusable } from '../../tv/Focusable';
import { TVFocusGuideView } from '../../tv/primitives';
import { Text } from '../../ui/Text';
import { colors, u } from '../../ui/theme';
import {
  acceptsTypedCharacter,
  applyKey,
  INITIAL_KEYBOARD_STATE,
  KEYBOARD_COLUMNS,
  keyboardRows,
  type KeyboardMode,
  type KeyboardState,
  type KeyDef,
} from './model';

export const KEY_WIDTH = 88;
export const KEY_HEIGHT = 76;
export const KEY_GAP = 10;
export const KEYBOARD_WIDTH = KEYBOARD_COLUMNS * KEY_WIDTH + (KEYBOARD_COLUMNS - 1) * KEY_GAP;

export interface OnScreenKeyboardProps {
  mode: KeyboardMode;
  value: string;
  onChange(value: string): void;
  /** The "Next" key (not shown for search). */
  onSubmit?(): void;
  submitLabel?: string;
  maxLength?: number;
  /** Accept typing on a hardware keyboard (browser preview, Bluetooth keyboards) while true. */
  acceptTyping?: boolean;
  /** Give the first key focus when the keyboard appears. */
  autoFocus?: boolean;
  testID?: string;
}

/**
 * The remote-operated keyboard: an alphabetical grid, a numbers / symbols layer, and big Space / Delete /
 * Clear keys. Hold Delete to clear. The grid remembers the last key when focus comes back to it.
 */
export function OnScreenKeyboard({
  mode,
  value,
  onChange,
  onSubmit,
  submitLabel = 'Next',
  maxLength = 256,
  acceptTyping = true,
  autoFocus,
  testID = 'keyboard',
}: OnScreenKeyboardProps) {
  const [state, setState] = useState<KeyboardState>(INITIAL_KEYBOARD_STATE);
  const latest = useRef({ value, onChange, onSubmit, mode, maxLength });
  latest.current = { value, onChange, onSubmit, mode, maxLength };
  // The first key takes focus when the keyboard appears, not again when a layer switch replaces the keys (focus
  // stays on the "123" / "abc" key, as on a TV's own keyboard).
  const [preferFirstKey, setPreferFirstKey] = useState(Boolean(autoFocus));

  const press = (key: KeyDef) => {
    setPreferFirstKey(false);
    const result = applyKey(latest.current.value, key, state, latest.current.maxLength);
    if (result.value !== latest.current.value) latest.current.onChange(result.value);
    if (result.state !== state) setState(result.state);
    if (result.submit) latest.current.onSubmit?.();
  };

  // Hardware keyboard (browser preview): printable characters type, Backspace deletes.
  useEffect(() => {
    if (Platform.OS !== 'web' || !acceptTyping) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const current = latest.current;
      if (event.key === 'Backspace') {
        event.preventDefault();
        current.onChange(current.value.slice(0, -1));
      } else if (acceptsTypedCharacter(current.mode, event.key)) {
        event.preventDefault();
        current.onChange((current.value + event.key).slice(0, current.maxLength));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [acceptTyping]);

  const rows = keyboardRows(mode, state);
  return (
    <TVFocusGuideView autoFocus style={styles.grid} testID={testID}>
      {rows.map((row, rowIndex) => (
        <View key={`row-${rowIndex}`} style={styles.row}>
          {row.map((key, keyIndex) => {
            const span = key.span ?? 1;
            const width = span * KEY_WIDTH + (span - 1) * KEY_GAP;
            const isSubmit = key.action === 'submit';
            const label = isSubmit ? submitLabel : key.label;
            const active = (key.action === 'shift' && state.shift) || (key.action === 'layer' && state.layer === 'symbols');
            return (
              <Focusable
                key={key.id}
                onPress={() => press(key)}
                onLongPress={key.action === 'delete' ? () => onChange('') : undefined}
                hasTVPreferredFocus={preferFirstKey && rowIndex === 0 && keyIndex === 0}
                focusScale={1.08}
                radius={u(12)}
                accessibilityLabel={key.name ?? label}
                testID={`${testID}-key-${key.id}`}
                contentStyle={({ focused }) => [
                  styles.key,
                  {
                    width: u(width),
                    backgroundColor: focused
                      ? colors.text
                      : isSubmit
                        ? colors.primaryFill
                        : active
                          ? colors.surfaceHover
                          : 'rgba(255,255,255,0.08)',
                  },
                ]}
              >
                {({ focused }) => (
                  <Text
                    variant="title"
                    weight={key.action === 'insert' && key.text && key.text.length === 1 ? 'semibold' : 'medium'}
                    tone={focused ? 'onLight' : 'default'}
                    numberOfLines={1}
                    style={{ fontSize: u(key.label.length > 3 ? 24 : 32) }}
                  >
                    {label}
                  </Text>
                )}
              </Focusable>
            );
          })}
        </View>
      ))}
    </TVFocusGuideView>
  );
}

const styles = StyleSheet.create({
  grid: {
    gap: u(KEY_GAP),
    width: u(KEYBOARD_WIDTH),
  },
  row: {
    flexDirection: 'row',
    gap: u(KEY_GAP),
  },
  key: {
    height: u(KEY_HEIGHT),
    alignItems: 'center',
    justifyContent: 'center',
  },
});
