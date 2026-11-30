import type { RowItem } from '@viaucloudy/contracts';
import { describe, expect, it } from 'vitest';
import { backFallback, followDeepLink } from '../src/app/gate';
import { focusAfterRemoval } from '../src/features/browse/MyListScreen';
import { rowItems } from '../src/features/browse/Row';
import { controlsFocusTarget } from '../src/features/player/PlayerScreen';
import { readTextScrolls } from '../src/features/settings/SettingsScreen';

/** Regression tests for bugs found while verifying the app on the live demo server. */

const card = (id: string): RowItem => ({ id, title: id }) as unknown as RowItem;
const ids = (items: RowItem[]) => items.map((i) => i.id);

describe('home rows show the home page’s fresh first page', () => {
  it('uses the row the home page returned, not an older cached first page (Continue Watching after watching)', () => {
    const cached = { pages: [{ items: [card('old-a'), card('old-b')] }] };
    expect(ids(rowItems([card('new'), card('old-a')], cached))).toEqual(['new', 'old-a']);
  });
  it('appends later pages, without duplicates', () => {
    const cached = { pages: [{ items: [card('a')] }, { items: [card('b'), card('c')] }, { items: [card('c'), card('d')] }] };
    expect(ids(rowItems([card('a'), card('b')], cached))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(rowItems([card('x')], undefined))).toEqual(['x']);
  });
});

describe('Back once there is no previous screen', () => {
  const browsing = { status: 'signedIn' as const, needsProfile: false, isEntitled: true };
  it('goes to Home from browsing screens, including “Who’s watching?” opened to switch profiles', () => {
    expect(backFallback(browsing, 'settings')).toBe('home');
    expect(backFallback(browsing, 'profiles')).toBe('home');
    expect(backFallback(browsing, 'title')).toBe('home');
  });
  it('asks to leave from Home and from every first screen (Samsung / LG certification)', () => {
    expect(backFallback(browsing, 'home')).toBe('exit');
    expect(backFallback({ ...browsing, needsProfile: true }, 'profiles')).toBe('exit');
    expect(backFallback({ ...browsing, isEntitled: false }, 'noMembership')).toBe('exit');
    expect(backFallback({ status: 'signedOut', needsProfile: false, isEntitled: false }, 'signIn')).toBe('exit');
  });
});

describe('deep links opened before browsing', () => {
  const browsing = { status: 'signedIn' as const, needsProfile: false, isEntitled: true };
  it('are followed once Home is reached after signing in / picking a profile', () => {
    expect(followDeepLink('/title/x', { ...browsing, needsProfile: true }, 'profiles', '/profiles')).toBe('keep');
    expect(followDeepLink('/title/x', browsing, 'home', '/home')).toBe('/title/x');
  });
  it('are done when the link itself is showing (session restored) — never replayed on a later sign-in', () => {
    expect(followDeepLink('/title/x', browsing, 'title', '/title/x')).toBeNull();
    expect(followDeepLink(null, browsing, 'home', '/home')).toBeNull();
    expect(followDeepLink('/home', browsing, 'home', '/home')).toBeNull();
  });
});

describe('player focus when the controls show / hide', () => {
  it('hiding the controls during Skip intro / Up next gives focus back to that button, not the video', () => {
    expect(controlsFocusTarget('player-play', false, 'overlay-upnext-play')).toBe('overlay-upnext-play');
    expect(controlsFocusTarget('player-tracks', false, 'overlay-skip-intro')).toBe('overlay-skip-intro');
    expect(controlsFocusTarget('player-play', false, null)).toBe('player-surface');
    expect(controlsFocusTarget('overlay-upnext-dismiss', false, 'overlay-upnext-play')).toBeNull();
  });
  it('never keeps focus on a button of the end / error screen once it closed (Watch again, Try again)', () => {
    expect(controlsFocusTarget('player-ended-replay', true, null)).toBe('player-play');
    expect(controlsFocusTarget('player-error-retry', true, null)).toBe('player-play');
    expect(controlsFocusTarget('player-ended-replay', false, null)).toBe('player-surface');
    expect(controlsFocusTarget('', true, null)).toBe('player-play');
  });
  it('keeps focus that is already on the controls', () => {
    expect(controlsFocusTarget('player-quality', true, null)).toBeNull();
    expect(controlsFocusTarget('player-surface', true, null)).toBe('player-play');
  });
});

describe('My List: focus after holding OK removed a card', () => {
  const items = [{ id: 'a' }, { id: 'c' }, { id: 'd' }];
  it('moves to the card that took its place, or the new last one', () => {
    expect(focusAfterRemoval(items, { id: 'b', index: 1 })).toBe('mylist:c');
    expect(focusAfterRemoval(items, { id: 'e', index: 3 })).toBe('mylist:d');
  });
  it('waits while the card is still listed, and goes to the rail when the list is empty', () => {
    expect(focusAfterRemoval([...items, { id: 'b' }], { id: 'b', index: 1 })).toBeNull();
    expect(focusAfterRemoval([], { id: 'b', index: 0 })).toBe('nav:myList');
  });
});

describe('legal text dialog', () => {
  it('Down scrolls the text, then (at its end) moves to Close', () => {
    expect(readTextScrolls(0, 600, 2000, 'down')).toBe(true);
    expect(readTextScrolls(1400, 600, 2000, 'down')).toBe(false);
    expect(readTextScrolls(0, 600, 400, 'down')).toBe(false); // short text: Close right away
    expect(readTextScrolls(0, 600, 2000, 'up')).toBe(false);
    expect(readTextScrolls(300, 600, 2000, 'up')).toBe(true);
  });
});
