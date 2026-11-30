/**
 * Native TV builds use the platform focus engine (Android TV / Fire TV / tvOS); the browser preview installs
 * its own (engine.web.ts).
 */
export function installFocusEngine(): void {}

/** Moves TV focus to a view (react-native-tvos `requestTVFocus`). */
export function focusElement(node: unknown): boolean {
  const view = node as { requestTVFocus?: () => void } | null;
  if (view && typeof view.requestTVFocus === 'function') {
    view.requestTVFocus();
    return true;
  }
  return false;
}
