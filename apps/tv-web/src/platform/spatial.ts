import {
  GetBoundingClientRectAdapter,
  init,
  setKeyMap,
  SpatialNavigation,
} from '@noriginmedia/norigin-spatial-navigation';
import { SPATIAL_KEY_MAP } from './keys';

let started = false;

/**
 * D-pad focus with norigin-spatial-navigation:
 * - layouts are measured with `getBoundingClientRect` — rows scroll with CSS transforms and the whole 1920×1080
 *   stage is scaled to the screen, which offset-based measuring would not see;
 * - the focused element also gets DOM focus (screen readers announce it; `preventScroll` keeps the browser from
 *   scrolling the transformed stage);
 * - arrow keys and OK only: Back and the media keys go through the app's own key handlers (lib/remote.ts).
 */
export function initSpatialNavigation(options: { debug?: boolean } = {}): void {
  if (started) return;
  started = true;
  init({
    layoutAdapter: GetBoundingClientRectAdapter,
    shouldFocusDOMNode: true,
    domNodeFocusOptions: { preventScroll: true },
    distanceCalculationMethod: 'center',
    debug: options.debug ?? false,
    visualDebug: false,
    // Screens are replaced as a whole and decide their own initial focus (`useScreenFocus`): a newly mounted element
    // that happens to reuse the focused key of the previous screen (the rail item) must not take focus back.
    focusOnPresetKey: false,
  });
  setKeyMap(SPATIAL_KEY_MAP);
}

export function destroySpatialNavigation(): void {
  if (!started) return;
  started = false;
  SpatialNavigation.destroy();
}

/** The focused element's key ('' when none). */
export const currentFocusKey = (): string => SpatialNavigation.getCurrentFocusKey() ?? '';
