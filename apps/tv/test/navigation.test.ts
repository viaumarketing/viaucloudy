import { describe, expect, it } from 'vitest';
import { pageScrollOffset, rowItemWidth, rowScrollOffset } from '../src/features/browse/layout';
import { parseWatchParams, watchHref } from '../src/features/player/links';
import { gateRedirect, type GateInput } from '../src/lib/gate';

const signedIn = (patch: Partial<GateInput> = {}): GateInput => ({
  status: 'signedIn',
  needsProfile: false,
  isEntitled: true,
  ...patch,
});

describe('session gate', () => {
  it('waits while the session loads or the server is unreachable', () => {
    expect(gateRedirect({ status: 'loading', needsProfile: false, isEntitled: false }, '/home')).toBeNull();
    expect(gateRedirect({ status: 'error', needsProfile: false, isEntitled: false }, '/home')).toBeNull();
  });

  it('sends signed-out viewers to the code sign-in, keeping the email sign-in reachable', () => {
    const out: GateInput = { status: 'signedOut', needsProfile: false, isEntitled: false };
    expect(gateRedirect(out, '/home')).toBe('/sign-in');
    expect(gateRedirect(out, '/')).toBe('/sign-in');
    expect(gateRedirect(out, '/sign-in')).toBeNull();
    expect(gateRedirect(out, '/sign-in/email')).toBeNull();
  });

  it('asks "Who\'s watching?" before anything else once signed in', () => {
    expect(gateRedirect(signedIn({ needsProfile: true }), '/sign-in')).toBe('/profiles');
    expect(gateRedirect(signedIn({ needsProfile: true }), '/profiles')).toBeNull();
  });

  it('keeps accounts without access on the "waiting for access" screen (profiles allowed)', () => {
    expect(gateRedirect(signedIn({ isEntitled: false }), '/home')).toBe('/no-access');
    expect(gateRedirect(signedIn({ isEntitled: false }), '/profiles')).toBeNull();
    expect(gateRedirect(signedIn({ isEntitled: false }), '/no-access')).toBeNull();
  });

  it('moves entitled viewers from the entry screens to Home and leaves them alone elsewhere', () => {
    expect(gateRedirect(signedIn(), '/')).toBe('/home');
    expect(gateRedirect(signedIn(), '/sign-in')).toBe('/home');
    expect(gateRedirect(signedIn(), '/no-access')).toBe('/home');
    expect(gateRedirect(signedIn(), '/profiles')).toBeNull(); // switching profiles
    expect(gateRedirect(signedIn(), '/title/abc')).toBeNull();
  });
});

describe('row and page scrolling', () => {
  it('puts the focused card at the left edge of its row (row memory scroll position)', () => {
    expect(rowScrollOffset(0, 'standard')).toBe(0);
    expect(rowScrollOffset(3, 'standard')).toBe(3 * (rowItemWidth('standard') + 24));
    expect(rowScrollOffset(2, 'top10')).toBe(2 * (rowItemWidth('top10') + 24));
    expect(rowScrollOffset(-1, 'standard')).toBe(0);
  });

  it('brings the focused row to the top of the rows area', () => {
    expect(pageScrollOffset(0)).toBe(0);
    expect(pageScrollOffset(512)).toBe(512);
  });
});

describe('player links (shared URL contract)', () => {
  it('builds /watch/{titleId}?episode=&t= links', () => {
    expect(watchHref({ titleId: 't1' })).toBe('/watch/t1');
    expect(watchHref({ titleId: 't1', episodeId: 'e1', positionMs: 95_400 })).toBe('/watch/t1?episode=e1&t=95');
    expect(watchHref({ titleId: 't1', positionMs: 0 })).toBe('/watch/t1');
    expect(watchHref({ titleId: 't1', episodeId: 'e1', fromBeginning: true })).toBe('/watch/t1?episode=e1&t=0');
  });

  it('parses them back (resume when t is missing, from the start for t=0)', () => {
    expect(parseWatchParams({ titleId: 't1' })).toEqual({ titleId: 't1', episodeId: null, startPositionMs: undefined });
    expect(parseWatchParams({ titleId: 't1', episode: 'e1', t: '95' })).toEqual({ titleId: 't1', episodeId: 'e1', startPositionMs: 95_000 });
    expect(parseWatchParams({ titleId: 't1', t: '0' })?.startPositionMs).toBe(0);
    expect(parseWatchParams({ titleId: 't1', t: 'abc' })?.startPositionMs).toBeUndefined();
    expect(parseWatchParams({})).toBeNull();
  });
});
