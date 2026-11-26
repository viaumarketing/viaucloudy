import { vi } from 'vitest';

/** Fake Next router state shared by the `next/navigation` mock in test/setup.ts. */
export const navigation = {
  pathname: '/',
  search: '',
  router: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  },
};

/** Puts the fake router (and jsdom's location, which guards read for `?query`) at `url`. */
export function setLocation(url: string) {
  const parsed = new URL(url, 'http://localhost');
  navigation.pathname = parsed.pathname;
  navigation.search = parsed.search;
  window.history.replaceState(null, '', `${parsed.pathname}${parsed.search}`);
}

export function resetNavigation() {
  setLocation('/');
  for (const fn of Object.values(navigation.router)) fn.mockReset();
}
