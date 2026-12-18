import { deriveSession, LOADING_SESSION, type SessionState } from '@vyntrix/app-core';
import { describe, expect, it } from 'vitest';
import { kidsProfile, makeMe } from '../../../test/fixtures';
import { decide, postAuthDestination } from './rules';

const view = (state: SessionState) => deriveSession(state);
const signedIn = (...args: Parameters<typeof makeMe>) => view({ status: 'signedIn', me: makeMe(...args) });

describe('decide', () => {
  it('waits while the session loads', () => {
    expect(decide('watch', view(LOADING_SESSION), '/browse')).toEqual({ type: 'pending' });
  });

  it('reports an unreachable server instead of redirecting', () => {
    const error = new TypeError('Failed to fetch');
    expect(decide('account', view({ status: 'error', error }), '/account')).toEqual({
      type: 'unavailable',
      error,
    });
  });

  it('sends signed-out visitors to login with next and a notice', () => {
    const decision = decide(
      'watch',
      view({ status: 'signedOut', reason: 'initial' }),
      '/title/42?tab=episodes',
    );
    expect(decision).toEqual({
      type: 'redirect',
      to: '/login?next=%2Ftitle%2F42%3Ftab%3Depisodes&notice=signin_required',
    });
  });

  it('explains an expired session', () => {
    expect(decide('account', view({ status: 'signedOut', reason: 'expired' }), '/account')).toEqual({
      type: 'redirect',
      to: '/login?next=%2Faccount&notice=session_expired',
    });
  });

  it('goes home after an explicit sign-out', () => {
    expect(decide('watch', view({ status: 'signedOut', reason: 'signed_out' }), '/browse')).toEqual({
      type: 'redirect',
      to: '/',
    });
  });

  it('asks to sign in on a page opened after signing out', () => {
    const signedOut = view({ status: 'signedOut', reason: 'signed_out' });
    expect(decide('account', signedOut, '/account', { signedOutToHome: false })).toEqual({
      type: 'redirect',
      to: '/login?next=%2Faccount&notice=signin_required',
    });
  });

  it('lets any signed-in account into account routes', () => {
    expect(
      decide('account', signedIn({ profile: null, entitlements: { active: false } }), '/profiles'),
    ).toEqual({ type: 'allow' });
  });

  it('sends accounts without access to the no-access page before asking for a profile', () => {
    expect(decide('watch', signedIn({ profile: null, entitlements: { active: false } }), '/browse')).toEqual({
      type: 'redirect',
      to: '/no-access?notice=access_required&next=%2Fbrowse',
    });
  });

  it('asks for a profile when none is selected', () => {
    expect(decide('watch', signedIn({ profile: null }), '/my-list')).toEqual({
      type: 'redirect',
      to: '/profiles?next=%2Fmy-list',
    });
  });

  it('treats staff as entitled', () => {
    expect(decide('watch', signedIn({ role: 'owner', entitlements: { active: false } }), '/browse')).toEqual({
      type: 'allow',
    });
  });

  it('routes kids profiles from the grown-up home to /kids', () => {
    expect(decide('watch', signedIn({ profile: kidsProfile() }), '/browse')).toEqual({
      type: 'redirect',
      to: '/kids',
    });
    expect(decide('watch', signedIn({ profile: kidsProfile() }), '/my-list')).toEqual({ type: 'allow' });
  });

  it('keeps members out of the admin dashboard', () => {
    expect(decide('staff', signedIn(), '/admin')).toEqual({ type: 'forbidden', reason: 'not_staff' });
    expect(decide('staff', signedIn({ role: 'admin' }), '/admin/users')).toEqual({ type: 'allow' });
    expect(decide('staff', signedIn({ role: 'owner', profile: kidsProfile() }), '/admin')).toEqual({
      type: 'forbidden',
      reason: 'restricted_profile',
    });
  });

  it('keeps a teen (below 18+) profile of a staff account out of the admin dashboard too', () => {
    const teen = { ...kidsProfile(), isKids: false, maturityLevel: 13 as const };
    expect(decide('staff', signedIn({ role: 'owner', profile: teen }), '/admin')).toEqual({
      type: 'forbidden',
      reason: 'restricted_profile',
    });
    // A teen is not a kids profile: the grown-up home stays theirs.
    expect(decide('watch', signedIn({ profile: teen }), '/browse')).toEqual({ type: 'allow' });
  });
});

describe('postAuthDestination', () => {
  it('sends new members without access to the no-access page (welcome after sign-up)', () => {
    const session = signedIn({ profile: null, entitlements: { active: false } });
    expect(postAuthDestination(session, null)).toBe('/no-access?notice=access_required');
    expect(postAuthDestination(session, null, { welcome: true })).toBe('/no-access?notice=welcome');
    expect(postAuthDestination(session, '/browse')).toBe(
      '/no-access?notice=access_required&next=%2Fbrowse',
    );
  });

  it('sends accounts with access to the profile picker, keeping next', () => {
    expect(postAuthDestination(signedIn({ profile: null }), '/my-list')).toBe('/profiles?next=%2Fmy-list');
  });

  it('honours non-watch destinations directly', () => {
    expect(
      postAuthDestination(signedIn({ profile: null, entitlements: { active: false } }), '/invite/abcdefgh12'),
    ).toBe('/invite/abcdefgh12');
    expect(postAuthDestination(signedIn({ role: 'owner', profile: null }), '/admin')).toBe('/admin');
  });

  it('picks the home of the selected profile', () => {
    expect(postAuthDestination(signedIn(), null)).toBe('/browse');
    expect(postAuthDestination(signedIn({ profile: kidsProfile() }), null)).toBe('/kids');
    expect(postAuthDestination(signedIn(), 'https://evil.test')).toBe('/browse');
  });
});
