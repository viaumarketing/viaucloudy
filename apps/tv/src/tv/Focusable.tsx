import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  type AccessibilityRole,
  type AccessibilityState,
  type LayoutChangeEvent,
  type LayoutRectangle,
  type StyleProp,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import { colors, focus as focusTokens, motion } from '../ui/theme';
import { focusElement } from './engine';
import { useFocusMemory } from './focusMemory';
import { ringFrame } from './ring';

export interface FocusState {
  focused: boolean;
}

export interface FocusableProps {
  children: ReactNode | ((state: FocusState) => ReactNode);
  onPress?: () => void;
  /** Hold "select" on the remote. */
  onLongPress?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Outer (layout) style. */
  style?: StyleProp<ViewStyle>;
  /** Style of the content box, which scales and carries the ring. */
  contentStyle?: StyleProp<ViewStyle> | ((state: FocusState) => StyleProp<ViewStyle>);
  /** Scale while focused (cards use `tv.focusScale`; pass 1 for none). */
  focusScale?: number;
  /** Draw the focus ring (default true). */
  ring?: boolean;
  /** Corner radius of the content box (the ring follows it). */
  radius?: number;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  disabled?: boolean;
  /** Not focusable at all (e.g. covered by a menu). */
  focusable?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  testID?: string;
  ref?: Ref<ViewInstance>;
}

const useNativeDriver = Platform.OS !== 'web';
const isWeb = Platform.OS === 'web';
/** Browser preview: how long Enter must be held for a long press (React Native's default). */
const LONG_PRESS_MS = 500;

/**
 * Everything the remote can focus: a Pressable whose content scales up (`tv.focusScale`) and shows the
 * `focusRing` outline (`tv.focusBorderWidth`) while focused. The focused element is remembered by the
 * screen's FocusMemoryScope so focus comes back to it after returning to the screen.
 */
export function Focusable({
  children,
  onPress,
  onLongPress,
  onFocus,
  onBlur,
  style,
  contentStyle,
  focusScale = 1.06,
  ring = true,
  radius = 12,
  disabled,
  focusable = true,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole = 'button',
  accessibilityState,
  testID,
  ref,
}: FocusableProps) {
  const [focused, setFocused] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;
  const node = useRef<ViewInstance | null>(null);
  const memory = useFocusMemory();
  // The ring is drawn next to the content box, not inside it: cards and buttons clip their content
  // (overflow hidden), which would clip a ring drawn inside them.
  const [contentLayout, setContentLayout] = useState<LayoutRectangle | null>(null);
  const onContentLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout;
    setContentLayout((current) =>
      current &&
      current.x === next.x &&
      current.y === next.y &&
      current.width === next.width &&
      current.height === next.height
        ? current
        : next,
    );
  }, []);
  const canFocus = focusable && !disabled;
  const canFocusRef = useRef(canFocus);
  canFocusRef.current = canFocus;
  // Browser preview: a held Select (Enter auto-repeat) is a long press; its release must not also press.
  const longPressed = useRef(false);

  useEffect(() => {
    Animated.timing(scale, {
      toValue: focused ? focusScale : 1,
      duration: motion.base,
      useNativeDriver,
    }).start();
  }, [focused, focusScale, scale]);

  // react-native-tvos moves focus to a view when it mounts with hasTVPreferredFocus or the prop turns true (not
  // when another prop such as `focusable` changes); the browser preview does the same here.
  useEffect(() => {
    if (!isWeb || !hasTVPreferredFocus) return;
    const timer = setTimeout(() => {
      if (canFocusRef.current) focusElement(node.current);
    }, 0);
    return () => clearTimeout(timer);
  }, [hasTVPreferredFocus]);

  // Browser preview: holding Enter (Select) is a long press, like holding Select on a TV remote. react-native-web
  // renders a <button>, which the browser clicks on every Enter keydown (auto-repeat included), so an element
  // with a long press takes Enter over: press on release, long press after LONG_PRESS_MS held.
  const handlers = useRef({ onPress, onLongPress });
  handlers.current = { onPress, onLongPress };
  const hasLongPress = Boolean(onLongPress) && !disabled;
  useEffect(() => {
    if (!isWeb || !hasLongPress || !focused) return;
    const target = node.current as unknown as HTMLElement | null;
    if (!target || typeof target.addEventListener !== 'function') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let down = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || down) return;
      down = true;
      longPressed.current = false;
      timer = setTimeout(() => {
        longPressed.current = true;
        handlers.current.onLongPress?.();
      }, LONG_PRESS_MS);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !down) return;
      event.preventDefault();
      event.stopPropagation();
      down = false;
      if (timer) clearTimeout(timer);
      if (longPressed.current) longPressed.current = false;
      else handlers.current.onPress?.();
    };
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    return () => {
      if (timer) clearTimeout(timer);
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
    };
  }, [focused, hasLongPress]);

  const setRef = useCallback(
    (instance: ViewInstance | null) => {
      node.current = instance;
      if (typeof ref === 'function') ref(instance);
      else if (ref && typeof ref === 'object') (ref as { current: ViewInstance | null }).current = instance;
    },
    [ref],
  );

  const handleFocus = useCallback(() => {
    setFocused(true);
    memory?.remember(node.current);
    onFocus?.();
  }, [memory, onFocus]);

  const handleBlur = useCallback(() => {
    setFocused(false);
    onBlur?.();
  }, [onBlur]);

  const state: FocusState = { focused };
  const resolvedContentStyle = typeof contentStyle === 'function' ? contentStyle(state) : contentStyle;
  const press = useCallback(() => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    onPress?.();
  }, [onPress]);

  return (
    <Pressable
      ref={setRef}
      style={style}
      onPress={disabled || !onPress ? undefined : press}
      onLongPress={disabled ? undefined : onLongPress}
      onFocus={handleFocus}
      onBlur={handleBlur}
      focusable={focusable}
      // react-native-web derives tabIndex from `disabled` only: say it explicitly for the browser preview.
      tabIndex={focusable ? 0 : -1}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ ...accessibilityState, disabled: disabled || undefined }}
      // The same states as ARIA props: react-native-web (browser preview) only renders these.
      aria-selected={accessibilityState?.selected}
      aria-checked={accessibilityState?.checked}
      aria-busy={accessibilityState?.busy}
      testID={testID}
    >
      <Animated.View
        onLayout={ring ? onContentLayout : undefined}
        style={[{ borderRadius: radius, transform: [{ scale }] }, resolvedContentStyle]}
      >
        {typeof children === 'function' ? children(state) : children}
      </Animated.View>
      {ring && focused && contentLayout ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ring,
            ringFrame(contentLayout, focusTokens.ring),
            {
              borderRadius: radius + focusTokens.ring * 1.5,
              borderWidth: focusTokens.ring,
              transform: [{ scale }],
            },
          ]}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    borderColor: colors.focusRing,
  },
});
