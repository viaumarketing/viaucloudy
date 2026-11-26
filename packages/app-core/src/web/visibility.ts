import type { VisibilitySource } from '../playback/adapter';

/**
 * Page visibility for `usePlayback({ visibility })`: reports hidden on `visibilitychange` and `pagehide`
 * (tab switched, window minimised, page being unloaded) so the resume point is saved right away.
 */
export const documentVisibility: VisibilitySource = {
  subscribe(listener) {
    if (typeof document === 'undefined') return () => undefined;
    const onChange = () => listener(document.visibilityState !== 'hidden');
    const onPageHide = () => listener(false);
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  },
};
