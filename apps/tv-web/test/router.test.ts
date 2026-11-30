import { describe, expect, it, vi } from 'vitest';
import { gateRedirect } from '../src/app/gate';
import { parseRoute, paths, pathFromHash, Router } from '../src/lib/router';

describe('routes (the shared URL contract)', () => {
  it('builds and parses the player address', () => {
    const path = paths.watch('t1', { episodeId: 'e2', t: 90.7, from: '/home' });
    expect(path).toBe('/watch/t1?episode=e2&t=90&from=%2Fhome');
    const route = parseRoute(path);
    expect(route.name).toBe('watch');
    expect(route.params.titleId).toBe('t1');
    expect(route.query.get('episode')).toBe('e2');
    expect(route.query.get('t')).toBe('90');
    expect(paths.watch('t1')).toBe('/watch/t1');
    expect(paths.watch('t1', { t: 0 })).toBe('/watch/t1?t=0');
  });

  it('parses titles, people, search and the sections', () => {
    expect(parseRoute(paths.title('a b')).params.id).toBe('a b');
    expect(parseRoute('/person/p1')).toMatchObject({ name: 'person', params: { id: 'p1' } });
    expect(parseRoute(paths.search('kit')).query.get('q')).toBe('kit');
    expect(parseRoute('/my-list').name).toBe('myList');
    expect(parseRoute('/home/').name).toBe('home');
    expect(parseRoute('/nope').name).toBe('notFound');
    expect(pathFromHash('#/title/x')).toBe('/title/x');
    expect(pathFromHash('#nothing')).toBeNull();
  });
});

describe('screen stack', () => {
  it('pushes, remembers the focus of the screen below and pops back', () => {
    let focus = 'card:row:1';
    const onChange = vi.fn();
    const router = new Router({ initialPath: '/home', captureFocus: () => focus, onChange });
    const home = router.getCurrent();
    router.push('/title/1');
    expect(router.depth).toBe(2);
    expect(home.memory.get('focus')).toBe('card:row:1');
    expect(onChange).toHaveBeenLastCalledWith('/title/1');
    focus = 'title-play';
    router.push('/watch/1');
    expect(router.back()).toBe(true);
    expect(router.getCurrent().path).toBe('/title/1');
    expect(router.back()).toBe(true);
    expect(router.getCurrent()).toBe(home);
    expect(router.back()).toBe(false);
  });

  it('replaces (sections), resets (gate) and goes back to a route', () => {
    const router = new Router({ initialPath: '/home' });
    const first = router.getCurrent();
    router.replace('/search');
    expect(router.depth).toBe(1);
    expect(router.getCurrent()).not.toBe(first);
    router.push('/title/1');
    router.push('/person/2');
    router.push('/title/3');
    expect(router.backTo((r) => r.name === 'search')).toBe(true);
    expect(router.depth).toBe(1);
    router.push('/title/1');
    router.reset('/profiles');
    expect(router.depth).toBe(1);
    expect(router.getCurrent().path).toBe('/profiles');
  });

  it('notifies subscribers and ignores pushing the screen already shown', () => {
    const router = new Router({ initialPath: '/home' });
    const listener = vi.fn();
    const unsubscribe = router.subscribe(listener);
    router.push('/home');
    expect(listener).not.toHaveBeenCalled();
    router.push('/my-list');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    router.back();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('session gate', () => {
  const signedIn = { status: 'signedIn' as const, needsProfile: false, isEntitled: true };
  it('sends signed-out viewers to sign in (email sign-in allowed)', () => {
    const out = { status: 'signedOut' as const, needsProfile: false, isEntitled: false };
    expect(gateRedirect(out, 'home')).toBe('/sign-in');
    expect(gateRedirect(out, 'signIn')).toBeNull();
    expect(gateRedirect(out, 'signInEmail')).toBeNull();
  });
  it('asks for a profile, then a membership, then browses', () => {
    expect(gateRedirect({ ...signedIn, needsProfile: true }, 'home')).toBe('/profiles');
    expect(gateRedirect({ ...signedIn, isEntitled: false }, 'home')).toBe('/no-membership');
    expect(gateRedirect({ ...signedIn, isEntitled: false }, 'profiles')).toBeNull();
    expect(gateRedirect(signedIn, 'signIn')).toBe('/home');
    expect(gateRedirect(signedIn, 'noMembership')).toBe('/home');
    expect(gateRedirect(signedIn, 'notFound')).toBe('/home');
    expect(gateRedirect(signedIn, 'title')).toBeNull();
    expect(gateRedirect(signedIn, 'profiles')).toBeNull(); // switching profiles
  });
  it('waits while loading or unreachable', () => {
    expect(gateRedirect({ status: 'loading', needsProfile: false, isEntitled: false }, 'home')).toBeNull();
    expect(gateRedirect({ status: 'error', needsProfile: false, isEntitled: false }, 'title')).toBeNull();
  });
});
