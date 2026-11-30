/**
 * Browser keyboard → TV remote event names, as react-native-tvos reports them (`eventType`, and
 * `eventKeyAction` 0 = key down, 1 = key up). Pure, unit tested.
 */
export interface RemoteKeyEvent {
  eventType: string;
  action: 0 | 1;
}

export function remoteEventForKey(key: string, keyUp: boolean, repeat: boolean): RemoteKeyEvent | null {
  const action: 0 | 1 = keyUp ? 1 : 0;
  switch (key) {
    case 'ArrowUp':
      return { eventType: 'up', action };
    case 'ArrowDown':
      return { eventType: 'down', action };
    case 'ArrowLeft':
      return { eventType: 'left', action };
    case 'ArrowRight':
      return { eventType: 'right', action };
    case 'Enter':
      return { eventType: repeat && !keyUp ? 'longSelect' : 'select', action };
    case ' ':
    case 'MediaPlayPause':
      return { eventType: 'playPause', action };
    case 'MediaFastForward':
      return { eventType: 'fastForward', action };
    case 'MediaRewind':
      return { eventType: 'rewind', action };
    default:
      return null;
  }
}
