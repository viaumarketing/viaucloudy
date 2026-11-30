'use client';

import { useEffect, useRef } from 'react';

/** What a key press asks the player to do. */
export type PlayerKeyAction =
  | { type: 'togglePlay' }
  | { type: 'seekBy'; deltaMs: number }
  /** `0`–`9`: jump to 0 %, 10 % … 90 %. */
  | { type: 'seekToFraction'; fraction: number }
  | { type: 'volumeBy'; delta: number }
  | { type: 'toggleMute' }
  | { type: 'toggleFullscreen' }
  | { type: 'toggleSubtitles' }
  | { type: 'nextEpisode' }
  /** Esc: leave fullscreen, else leave the player. */
  | { type: 'escape' };

export const SEEK_STEP_MS = 10_000;
export const VOLUME_STEP = 0.05;

type KeyInfo = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/**
 * The player's shortcuts: Space / K play-pause, ← / J and → / L ∓10 s, ↑ / ↓ volume, M mute, F fullscreen,
 * C subtitles, N next episode, 0–9 jump, Esc. Browser shortcuts (Ctrl / ⌘ / Alt combinations) are left alone.
 */
export function keyToAction(event: KeyInfo): PlayerKeyAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  switch (event.key) {
    case ' ':
    case 'Spacebar':
    case 'k':
    case 'K':
    case 'MediaPlayPause':
      return { type: 'togglePlay' };
    case 'ArrowLeft':
    case 'j':
    case 'J':
      return { type: 'seekBy', deltaMs: -SEEK_STEP_MS };
    case 'ArrowRight':
    case 'l':
    case 'L':
      return { type: 'seekBy', deltaMs: SEEK_STEP_MS };
    case 'ArrowUp':
      return { type: 'volumeBy', delta: VOLUME_STEP };
    case 'ArrowDown':
      return { type: 'volumeBy', delta: -VOLUME_STEP };
    case 'm':
    case 'M':
      return { type: 'toggleMute' };
    case 'f':
    case 'F':
      return { type: 'toggleFullscreen' };
    case 'c':
    case 'C':
      return { type: 'toggleSubtitles' };
    case 'n':
    case 'N':
    case 'MediaTrackNext':
      return { type: 'nextEpisode' };
    case 'Escape':
    case 'Esc':
      return { type: 'escape' };
    default:
      if (/^[0-9]$/.test(event.key)) return { type: 'seekToFraction', fraction: Number(event.key) / 10 };
      return null;
  }
}

/**
 * Widgets that use these keys themselves (menus, dialogs, tabs, lists, text fields). Sliders are not listed: the
 * seek bar and the volume slider take their arrow keys (`preventDefault`) and leave the other shortcuts working.
 */
const OWN_KEYS_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="menu"], [role="menubar"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tablist"], [role="radiogroup"], [role="combobox"]';
/** Space / Enter activate a focused button or link: the browser's own click wins. */
const ACTIVATABLE_SELECTOR = 'button, a[href], [role="button"], [role="link"], summary';

/** Whether the player should leave this key press to the focused element. */
export function isOwnedByTarget(target: EventTarget | null, key: string): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const element = target as Element;
  if (element.closest(OWN_KEYS_SELECTOR)) return key !== 'Escape' || !!element.closest('input, textarea');
  if ((key === ' ' || key === 'Enter') && element.closest(ACTIVATABLE_SELECTOR)) return true;
  return false;
}

export interface PlayerKeyboardOptions {
  onAction: (action: PlayerKeyAction, event: KeyboardEvent) => boolean | void;
  enabled?: boolean;
}

/**
 * Binds the shortcuts to the window. Ignores presses another handler already took (`defaultPrevented`, e.g. an
 * open menu closing on Esc), keys the focused widget uses itself, and auto-repeat for toggles. `onAction` returns
 * false when it did not handle the action (the browser default then stays).
 */
export function usePlayerKeyboard({ onAction, enabled = true }: PlayerKeyboardOptions): void {
  const handler = useRef(onAction);
  handler.current = onAction;
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const action = keyToAction(event);
      if (!action) return;
      if (isOwnedByTarget(event.target, event.key)) return;
      const repeatable = action.type === 'seekBy' || action.type === 'volumeBy';
      if (event.repeat && !repeatable) {
        event.preventDefault();
        return;
      }
      if (handler.current(action, event) === false) return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
