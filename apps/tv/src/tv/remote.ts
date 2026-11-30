import { useRef } from 'react';
import { useTVEventHandler, type TVRemoteEvent } from './primitives';

/**
 * Remote buttons the app reacts to directly (outside the focus engine): the player's seek / play-pause /
 * controls toggling and long presses. Arrow presses still move focus as usual.
 */
export type RemoteKey =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'longSelect'
  | 'playPause'
  | 'fastForward'
  | 'rewind';

const KEYS = new Set<RemoteKey>([
  'up',
  'down',
  'left',
  'right',
  'select',
  'longSelect',
  'playPause',
  'fastForward',
  'rewind',
]);

/**
 * react-native-tvos event → remote key press. Android TV reports key down (eventKeyAction 0) and key up (1);
 * Apple TV reports presses without an action. Releases, swipes and focus bookkeeping events are ignored.
 * Pure, unit tested.
 */
export function normalizeRemoteEvent(event: Pick<TVRemoteEvent, 'eventType' | 'eventKeyAction'> | null | undefined): RemoteKey | null {
  if (!event) return null;
  // Typed as a string by react-native-tvos, delivered as a number on Android TV.
  const action = event.eventKeyAction as unknown;
  if (action === 1 || action === '1' || action === 'up') return null;
  const type = event.eventType as RemoteKey;
  return KEYS.has(type) ? type : null;
}

/** Calls `onKey` for every remote button press while `enabled`. */
export function useRemote(onKey: (key: RemoteKey) => void, enabled = true): void {
  const ref = useRef(onKey);
  ref.current = onKey;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useTVEventHandler((event) => {
    if (!enabledRef.current) return;
    const key = normalizeRemoteEvent(event);
    if (key) ref.current(key);
  });
}
