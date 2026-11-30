import { describe, expect, it } from 'vitest';
import {
  followLink,
  isContentPath,
  routes,
  safeFrom,
  safeHttpUrl,
  startPositionFromParam,
  withQuery,
} from '../src/lib/routes';

describe('routes (URL contract shared with the web app)', () => {
  it('builds title, person and search paths', () => {
    expect(routes.title('abc')).toBe('/title/abc');
    expect(routes.person('p 1')).toBe('/person/p%201');
    expect(routes.search('Ironwood Parade')).toBe('/search?q=Ironwood%20Parade');
    expect(routes.search()).toBe('/search');
  });

  it('builds the player path with optional episode, start and return path', () => {
    expect(routes.watch('t1')).toBe('/watch/t1');
    expect(routes.watch('t1', { episodeId: 'e2', t: 62.7, from: '/title/t1' })).toBe(
      '/watch/t1?episode=e2&t=62&from=%2Ftitle%2Ft1',
    );
    expect(routes.watch('t1', { t: 0 })).toBe('/watch/t1?t=0');
    expect(routes.watch('t1', { t: null, episodeId: null })).toBe('/watch/t1');
  });
});

describe('player parameters', () => {
  it('accepts only app paths as "from" (never another origin or the player itself)', () => {
    expect(safeFrom('/title/abc')).toBe('/title/abc');
    expect(safeFrom('//evil.example')).toBeNull();
    expect(safeFrom('https://evil.example')).toBeNull();
    expect(safeFrom('/watch/abc')).toBeNull();
    expect(safeFrom(undefined)).toBeNull();
  });

  it('rejects backslash and control-character tricks that browsers turn into another origin', () => {
    expect(safeFrom('/\\evil.example')).toBeNull();
    expect(safeFrom('/\\/evil.example')).toBeNull();
    expect(safeFrom('/title/a\nb')).toBeNull();
    expect(safeFrom('/title/a\u0000')).toBeNull();
    expect(safeFrom('/search?q=a%20b')).toBe('/search?q=a%20b');
  });

  it('reads "t" in seconds', () => {
    expect(startPositionFromParam('90')).toBe(90_000);
    expect(startPositionFromParam('1.5')).toBe(1500);
    expect(startPositionFromParam('0')).toBeUndefined();
    expect(startPositionFromParam('-3')).toBeUndefined();
    expect(startPositionFromParam('abc')).toBeUndefined();
  });
});

describe('deep links', () => {
  it('recognises content paths', () => {
    expect(isContentPath('/title/abc')).toBe(true);
    expect(isContentPath('/search')).toBe(true);
    expect(isContentPath('/watch/x')).toBe(true);
    expect(isContentPath('/')).toBe(false);
    expect(isContentPath('/settings')).toBe(false);
    expect(isContentPath(null)).toBe(false);
  });

  it('rebuilds the query from global params, without the path segments', () => {
    expect(withQuery('/watch/t1', { titleId: 't1', episode: 'e2', t: '30' })).toBe(
      '/watch/t1?episode=e2&t=30',
    );
    expect(withQuery('/title/abc', { id: 'abc' })).toBe('/title/abc');
  });

  it('keeps query values that happen to equal a path segment', () => {
    expect(withQuery('/search', { q: 'search' })).toBe('/search?q=search');
    expect(withQuery('/watch/t1', { titleId: 't1', episode: 't1' })).toBe('/watch/t1?episode=t1');
  });
});

describe('followLink (a link opened before the viewer could watch)', () => {
  it('waits while signed out or while the profile picker is still up', () => {
    expect(followLink('/title/abc', { watching: false, pathname: '/sign-in' })).toBe('wait');
    // The picker replaces itself with Home once the profile is active: opening the link from there would be
    // undone by that replace (the link landed on Home instead of the title).
    expect(followLink('/title/abc', { watching: true, pathname: '/profiles' })).toBe('wait');
  });

  it('opens the link from Home once the viewer may watch', () => {
    expect(followLink('/title/abc', { watching: true, pathname: '/' })).toEqual({ open: '/title/abc' });
    expect(followLink('/watch/t1?episode=e2', { watching: true, pathname: '/' })).toEqual({
      open: '/watch/t1?episode=e2',
    });
  });

  it('drops a link that is already on screen, or none', () => {
    expect(followLink('/title/abc', { watching: true, pathname: '/title/abc' })).toBe('drop');
    expect(followLink('/search?q=moon', { watching: true, pathname: '/search' })).toBe('drop');
    expect(followLink(null, { watching: true, pathname: '/' })).toBe('drop');
  });
});

describe('safeHttpUrl (addresses from the server opened in the browser)', () => {
  it('accepts absolute http(s) URLs', () => {
    expect(safeHttpUrl('https://watch.example.com/terms')).toBe('https://watch.example.com/terms');
    expect(safeHttpUrl(' http://192.168.1.20:8080 ')).toBe('http://192.168.1.20:8080/');
  });

  it('refuses scripts, data, custom schemes, relative paths and junk', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<script>1</script>')).toBeNull();
    expect(safeHttpUrl('viaucloudy://title/1')).toBeNull();
    expect(safeHttpUrl('//evil.example')).toBeNull();
    expect(safeHttpUrl('/terms')).toBeNull();
    expect(safeHttpUrl('https://')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl(42)).toBeNull();
  });
});
