/**
 * Remote control keys of Samsung Tizen and LG webOS TVs (and their keyboard stand-ins in a desktop browser), mapped
 * to the app's actions. Pure: unit tested.
 *
 * | Action        | Tizen                          | webOS        | Browser                      |
 * | ------------- | ------------------------------ | ------------ | ---------------------------- |
 * | arrows / OK   | 37–40 / 13                     | 37–40 / 13   | arrow keys / Enter           |
 * | Back          | 10009 (Return)                 | 461          | Escape, Backspace            |
 * | Play          | 415 (MediaPlay)                | 415          | MediaPlay                    |
 * | Pause         | 19 (MediaPause)                | 19           | MediaPause                   |
 * | Play / pause  | 10252 (MediaPlayPause)         | —            | MediaPlayPause, Space        |
 * | Stop          | 413 (MediaStop)                | 413          | MediaStop                    |
 * | Fast-forward  | 417 (MediaFastForward)         | 417          | MediaFastForward             |
 * | Rewind        | 412 (MediaRewind)              | 412          | MediaRewind                  |
 * | Exit          | 10182 (handled by the system)  | —            | —                            |
 *
 * Tizen delivers the media keys only after `tizen.tvinputdevice.registerKey()` (see `registerTizenKeys`); webOS
 * delivers Back to the app only with `"disableBackHistoryAPI": true` in appinfo.json.
 */

export type RemoteKey =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'enter'
  | 'back'
  | 'play'
  | 'pause'
  | 'playPause'
  | 'stop'
  | 'fastForward'
  | 'rewind';

export const KEY_CODES = {
  left: 37,
  up: 38,
  right: 39,
  down: 40,
  enter: 13,
  escape: 27,
  backspace: 8,
  space: 32,
  tizenBack: 10009,
  webosBack: 461,
  play: 415,
  pause: 19,
  playPause: 10252,
  stop: 413,
  fastForward: 417,
  rewind: 412,
  tizenExit: 10182,
} as const;

const BY_CODE: Record<number, RemoteKey> = {
  [KEY_CODES.left]: 'left',
  [KEY_CODES.up]: 'up',
  [KEY_CODES.right]: 'right',
  [KEY_CODES.down]: 'down',
  [KEY_CODES.enter]: 'enter',
  [KEY_CODES.escape]: 'back',
  [KEY_CODES.backspace]: 'back',
  [KEY_CODES.tizenBack]: 'back',
  [KEY_CODES.webosBack]: 'back',
  [KEY_CODES.play]: 'play',
  [KEY_CODES.pause]: 'pause',
  [KEY_CODES.playPause]: 'playPause',
  [KEY_CODES.stop]: 'stop',
  [KEY_CODES.fastForward]: 'fastForward',
  [KEY_CODES.rewind]: 'rewind',
  [KEY_CODES.space]: 'playPause',
};

const BY_KEY: Record<string, RemoteKey> = {
  ArrowLeft: 'left',
  ArrowUp: 'up',
  ArrowRight: 'right',
  ArrowDown: 'down',
  Left: 'left',
  Up: 'up',
  Right: 'right',
  Down: 'down',
  Enter: 'enter',
  Escape: 'back',
  Esc: 'back',
  Backspace: 'back',
  GoBack: 'back',
  BrowserBack: 'back',
  XF86Back: 'back',
  MediaPlay: 'play',
  MediaPause: 'pause',
  MediaPlayPause: 'playPause',
  MediaStop: 'stop',
  MediaFastForward: 'fastForward',
  MediaRewind: 'rewind',
  ' ': 'playPause',
};

export interface KeyLike {
  keyCode?: number;
  which?: number;
  key?: string;
}

/** The action of a key event, or null for keys the app ignores. `key` is preferred, the numeric code is the fallback. */
export function remoteKeyOf(event: KeyLike): RemoteKey | null {
  // TV remotes report `key` as "Unidentified" (or nothing) for their own buttons: trust the code then.
  const code = event.keyCode || event.which || 0;
  if (code in BY_CODE && (code >= 400 || code === KEY_CODES.pause || code >= 10000)) return BY_CODE[code]!;
  if (event.key && event.key in BY_KEY) return BY_KEY[event.key]!;
  return BY_CODE[code] ?? null;
}

/** Keys a spatial navigation handles (arrows + OK); every other action goes through the app's key handlers. */
export const isNavigationKey = (key: RemoteKey): key is 'up' | 'down' | 'left' | 'right' | 'enter' =>
  key === 'up' || key === 'down' || key === 'left' || key === 'right' || key === 'enter';

export const isMediaKey = (key: RemoteKey): boolean =>
  key === 'play' ||
  key === 'pause' ||
  key === 'playPause' ||
  key === 'stop' ||
  key === 'fastForward' ||
  key === 'rewind';

/** The Tizen key names (`tizen.tvinputdevice`) that must be registered before the app receives them. */
export const TIZEN_MEDIA_KEYS = [
  'MediaPlay',
  'MediaPause',
  'MediaPlayPause',
  'MediaStop',
  'MediaFastForward',
  'MediaRewind',
  // Number keys (PIN pad, on remotes that have them): 48–57, like a keyboard's digits.
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
] as const;

/** Key codes norigin-spatial-navigation listens to (the defaults plus nothing else: OK is Enter on both TVs). */
export const SPATIAL_KEY_MAP = {
  left: [KEY_CODES.left, 'ArrowLeft'],
  up: [KEY_CODES.up, 'ArrowUp'],
  right: [KEY_CODES.right, 'ArrowRight'],
  down: [KEY_CODES.down, 'ArrowDown'],
  enter: [KEY_CODES.enter, 'Enter'],
};
