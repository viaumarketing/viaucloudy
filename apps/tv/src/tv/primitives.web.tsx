/**
 * Browser preview of the TV app: stand-ins for the react-native-tvos focus primitives. `TVFocusGuideView`
 * renders a View tagged for the web focus engine (tv/engine.web.ts), which implements `autoFocus` (focus
 * memory) and `trapFocus*`; remote events come from the keyboard (arrows, Enter, Space, Escape).
 */
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import { guideDestinations } from './guides.web';
import { remoteEventForKey, type RemoteKeyEvent } from './remoteKeys';

export interface TVRemoteEvent {
  eventType: string;
  eventKeyAction?: number | string;
  tag?: number;
  body?: unknown;
}

type GuideProps = ViewProps & {
  autoFocus?: boolean;
  trapFocusUp?: boolean;
  trapFocusDown?: boolean;
  trapFocusLeft?: boolean;
  trapFocusRight?: boolean;
  destinations?: unknown[];
  enabled?: boolean;
  focusable?: boolean;
  children?: ReactNode;
};

export function TVFocusGuideView({
  autoFocus,
  trapFocusUp,
  trapFocusDown,
  trapFocusLeft,
  trapFocusRight,
  destinations,
  enabled = true,
  focusable: _focusable,
  style,
  ...rest
}: GuideProps) {
  const dataSet = {
    tvGuide: 'true',
    ...(autoFocus ? { tvAutofocus: 'true' } : {}),
    ...(trapFocusUp ? { tvTrapUp: 'true' } : {}),
    ...(trapFocusDown ? { tvTrapDown: 'true' } : {}),
    ...(trapFocusLeft ? { tvTrapLeft: 'true' } : {}),
    ...(trapFocusRight ? { tvTrapRight: 'true' } : {}),
  };
  const destinationsRef = useRef(destinations);
  destinationsRef.current = destinations;
  const node = useRef<Element | null>(null);
  const setNode = useCallback((element: unknown) => {
    node.current = element as Element | null;
  }, []);
  useEffect(() => {
    if (!node.current) return;
    if (destinations?.length) guideDestinations.set(node.current, destinations.filter(Boolean));
    else guideDestinations.delete(node.current);
  });
  return (
    <View
      ref={setNode as never}
      {...rest}
      style={[style, !enabled && { display: 'none' }]}
      {...({ dataSet } as object)}
    />
  );
}

export const TVEventControl = {
  enableTVMenuKey() {},
  disableTVMenuKey() {},
  enableTVPanGesture() {},
  disableTVPanGesture() {},
  enableGestureHandlersCancelTouches() {},
  disableGestureHandlersCancelTouches() {},
};

/** Keyboard → TV remote events (Enter = select, Space = play/pause, arrows, media keys). */
export function useTVEventHandler(handler: (event: TVRemoteEvent) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mapped: RemoteKeyEvent | null = remoteEventForKey(event.key, event.type === 'keyup', event.repeat);
      if (!mapped) return;
      // Space is the remote's Play/Pause here: it must not also press the focused button (browsers click a
      // focused <button> on Space).
      if (mapped.eventType === 'playPause') event.preventDefault();
      ref.current({ eventType: mapped.eventType, eventKeyAction: mapped.action });
    };
    // Capture phase: react-native-web stops Enter / Space from bubbling out of a focused pressable, while the
    // TV reports remote buttons whatever has focus.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, []);
}

export const isTVOS = false;
export const isWebPreview = true;
