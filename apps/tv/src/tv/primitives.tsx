/**
 * The TV focus primitives of react-native-tvos. Metro picks `primitives.web.tsx` for the browser preview (same extension on purpose: Metro tries extensions before platform suffixes), which
 * emulates them (see tv/engine.web.ts).
 */
import { Platform } from 'react-native';

export { TVEventControl, TVFocusGuideView, useTVEventHandler } from 'react-native';
export type { TVRemoteEvent } from 'react-native';

/** Apple TV (the remote's Menu / Back button only reaches the app while the menu key is enabled). */
export const isTVOS = Platform.OS === 'ios' && Platform.isTV;
export const isWebPreview = false;
