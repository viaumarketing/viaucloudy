import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { useEffect } from 'react';

/** Focuses `key` once after mount (for screens outside the router, e.g. the first-run server screen). */
export function useScreenFocusStandalone(key: string): void {
  useEffect(() => {
    void setFocus(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
