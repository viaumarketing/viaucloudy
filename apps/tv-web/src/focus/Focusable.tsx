import {
  FocusContext,
  useFocusable,
  type Direction,
  type FocusableComponentLayout,
  type FocusDetails,
} from '@noriginmedia/norigin-spatial-navigation';
import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/** Holding OK this long is a long press (cards: My List / title page). */
export const LONG_PRESS_MS = 600;

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export interface FocusableProps {
  focusKey?: string;
  /** OK / Enter (and a click of the LG Magic Remote pointer). Auto-repeat while OK is held never presses twice. */
  onEnter?: () => void;
  /**
   * Holding OK for `LONG_PRESS_MS`. With it, a short press acts when OK is released (so the two can be told apart).
   */
  onLongEnter?: () => void;
  /** Focus arrived (by D-pad, pointer or `setFocus`). */
  onFocused?: (layout: FocusableComponentLayout, details: FocusDetails) => void;
  onBlurred?: () => void;
  /** Return false to stop the spatial navigation from moving focus in that direction. */
  onArrow?: (direction: Direction) => boolean;
  disabled?: boolean;
  className?: string;
  focusedClassName?: string;
  style?: CSSProperties;
  /** Accessible name (when the content is not plain text, e.g. artwork). */
  label?: string;
  role?: string;
  /** `aria-pressed` / `aria-checked` for toggles and options. */
  pressed?: boolean;
  checked?: boolean;
  testId?: string;
  children?: ReactNode | ((focused: boolean) => ReactNode);
}

/**
 * Anything the remote can focus: registers with the spatial navigation, mirrors focus into DOM focus (for screen
 * readers) and the `is-focused` class (styling: lift, ring, zoom). The LG Magic Remote is a pointer, so hovering
 * also focuses and a click presses.
 */
export function Focusable({
  focusKey,
  onEnter,
  onLongEnter,
  onFocused,
  onBlurred,
  onArrow,
  disabled = false,
  className,
  focusedClassName = 'is-focused',
  style,
  label,
  role = 'button',
  pressed,
  checked,
  testId,
  children,
}: FocusableProps) {
  const onArrowPress = useCallback((direction: string) => (onArrow ? onArrow(direction as Direction) : true), [onArrow]);
  const press = useRef<{ timer: ReturnType<typeof setTimeout> | null; long: boolean; down: boolean }>({
    timer: null,
    long: false,
    down: false,
  });
  const latest = useRef({ onEnter, onLongEnter });
  latest.current = { onEnter, onLongEnter };
  useEffect(
    () => () => {
      if (press.current.timer) clearTimeout(press.current.timer);
    },
    [],
  );
  const onEnterPress = useCallback((_props: object, details: { pressedKeys?: Record<string, number> }) => {
    const repeat = (details?.pressedKeys?.enter ?? 1) > 1;
    const state = press.current;
    if (!latest.current.onLongEnter) {
      if (!repeat) latest.current.onEnter?.();
      return;
    }
    if (repeat || state.down) return;
    state.down = true;
    state.long = false;
    state.timer = setTimeout(() => {
      state.timer = null;
      state.long = true;
      latest.current.onLongEnter?.();
    }, LONG_PRESS_MS);
  }, []);
  const onEnterRelease = useCallback(() => {
    const state = press.current;
    if (!state.down) return;
    state.down = false;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (!state.long) latest.current.onEnter?.();
  }, []);
  const { ref, focused, focusSelf } = useFocusable<object, HTMLDivElement>({
    focusKey,
    focusable: !disabled,
    onEnterPress,
    onEnterRelease,
    onFocus: onFocused ? (layout, _props, details) => onFocused(layout, details) : undefined,
    onBlur: () => {
      // A press that started here and was released elsewhere (or never) must not block the next one.
      const state = press.current;
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      state.down = false;
      onBlurred?.();
    },
    onArrowPress,
  });
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={role}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-pressed={pressed}
      aria-checked={checked}
      data-focus-key={focusKey}
      data-testid={testId}
      className={cx('focusable', className, focused && focusedClassName, disabled && 'is-disabled')}
      style={style}
      onMouseEnter={disabled ? undefined : () => focusSelf()}
      onClick={disabled ? undefined : () => onEnter?.()}
    >
      {typeof children === 'function' ? children(focused) : children}
    </div>
  );
}

export interface FocusGroupProps {
  focusKey?: string;
  className?: string;
  style?: CSSProperties;
  /** Child focused when focus enters the group for the first time (later: the child focused last). */
  preferredChildFocusKey?: string;
  /** Come back to the child focused last (row memory). Default true. */
  saveLastFocusedChild?: boolean;
  /** Keep focus inside: never leave the group in these directions (dialogs: all four). */
  boundary?: Direction[] | boolean;
  /** Re-render with `hasFocusedChild` (costs a render per focus change inside — only where needed). */
  trackChildren?: boolean;
  /** Takes focus when an arrow key is pressed while nothing has focus (the screen's safety net). */
  forceFocus?: boolean;
  onFocusWithinChange?: (focusWithin: boolean) => void;
  role?: string;
  label?: string;
  testId?: string;
  children: ReactNode | ((hasFocusedChild: boolean) => ReactNode);
}

/** A container of focusables (row, grid, button bar, dialog): row memory, preferred child, focus boundaries. */
export function FocusGroup({
  focusKey,
  className,
  style,
  preferredChildFocusKey,
  saveLastFocusedChild = true,
  boundary,
  trackChildren = false,
  forceFocus = false,
  role,
  label,
  testId,
  children,
}: FocusGroupProps) {
  const { ref, focusKey: key, hasFocusedChild } = useFocusable<object, HTMLDivElement>({
    focusKey,
    saveLastFocusedChild,
    trackChildren: trackChildren || typeof children === 'function',
    preferredChildFocusKey,
    forceFocus,
    isFocusBoundary: boundary === true || (Array.isArray(boundary) && boundary.length > 0),
    focusBoundaryDirections: Array.isArray(boundary) ? boundary : undefined,
  });
  return (
    <FocusContext.Provider value={key}>
      <div
        ref={ref}
        className={cx(className, hasFocusedChild && 'has-focus')}
        style={style}
        role={role}
        aria-label={label}
        data-focus-key={focusKey}
        data-testid={testId}
      >
        {typeof children === 'function' ? children(hasFocusedChild) : children}
      </div>
    </FocusContext.Provider>
  );
}
