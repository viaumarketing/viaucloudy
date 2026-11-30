// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { installFocusEngine } from '../src/tv/engine.web';
import { guideDestinations } from '../src/tv/guides.web';

/**
 * The browser preview's D-pad engine against the react-native-tvos rules it emulates: trapFocus* searches inside
 * the trapping guide only, a guide with autoFocus / destinations is a focus target across its whole frame
 * (row memory, destinations), lost focus comes back near where it was, and a held Select presses once.
 */

type Box = [left: number, top: number, width: number, height: number];

function place(element: HTMLElement, [left, top, width, height]: Box) {
  element.getBoundingClientRect = () =>
    ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) }) as DOMRect;
}

function button(id: string, box: Box, parent: HTMLElement = document.body): HTMLButtonElement {
  const element = document.createElement('button');
  element.dataset.testid = id;
  element.tabIndex = 0;
  place(element, box);
  parent.appendChild(element);
  return element;
}

function guide(box: Box, data: Record<string, string>, parent: HTMLElement = document.body): HTMLDivElement {
  const element = document.createElement('div');
  element.dataset.tvGuide = 'true';
  Object.assign(element.dataset, data);
  place(element, box);
  parent.appendChild(element);
  return element;
}

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null;

beforeAll(() => installFocusEngine());
beforeEach(() => {
  document.body.innerHTML = '';
});

describe('browser preview focus engine', () => {
  it('trapFocusDown searches inside the trap: Down in the expanded rail goes to the next section, not into overlapping content', () => {
    // The expanded rail (Search, Home) overlaps the search keyboard; the key "v" scores better than Home globally.
    const rail = guide([0, 0, 396, 1080], { tvTrapDown: 'true', tvTrapUp: 'true', tvTrapLeft: 'true' });
    const search = button('nav-search', [28, 395, 340, 72], rail);
    button('nav-home', [28, 477, 340, 72], rail);
    const keyboard = guide([184, 188, 676, 420], { tvAutofocus: 'true' });
    button('key-v', [190, 446, 88, 76], keyboard);
    search.focus();
    press('ArrowDown');
    expect(focusedId()).toBe('nav-home');
    press('ArrowDown');
    expect(focusedId()).toBe('nav-home'); // the last section: trapped, nothing below inside the rail
  });

  it('moving onto a row (an autoFocus guide) lands on the card focused there last', () => {
    const top = guide([160, 600, 1760, 220], { tvAutofocus: 'true' });
    button('top-0', [184, 620, 312, 176], top);
    const remembered = button('top-3', [1192, 620, 312, 176], top);
    const bottom = guide([160, 860, 1760, 220], { tvAutofocus: 'true' });
    const below = button('bottom-0', [184, 880, 312, 176], bottom);
    remembered.focus();
    below.focus();
    press('ArrowUp');
    expect(focusedId()).toBe('top-3');
  });

  it('a guide entered for the first time focuses its first child; destinations win over everything', () => {
    const tabs = guide([120, 200, 1680, 60], {});
    const season1 = button('season-1', [120, 200, 160, 56], tabs);
    const season2 = button('season-2', [300, 200, 160, 56], tabs);
    guideDestinations.set(tabs, [season2]);
    const episodes = guide([120, 300, 1680, 400], { tvAutofocus: 'true' });
    button('episode-1', [120, 300, 440, 392], episodes);
    const second = button('episode-2', [588, 300, 440, 392], episodes);
    second.focus();
    press('ArrowUp');
    expect(focusedId()).toBe('season-2');
    void season1;

    const actions = guide([120, 900, 1680, 90], { tvAutofocus: 'true' });
    button('play', [120, 900, 200, 84], actions);
    button('my-list', [600, 900, 200, 84], actions);
    second.focus();
    press('ArrowDown');
    expect(focusedId()).toBe('play');
  });

  it('brings lost focus back next to where it was (the focused card was removed)', () => {
    button('card-0', [184, 200, 312, 176]);
    const removed = button('card-1', [520, 200, 312, 176]);
    button('card-2', [856, 200, 312, 176]);
    removed.focus();
    removed.remove();
    expect(document.activeElement).toBe(document.body);
    press('ArrowRight');
    expect(['card-0', 'card-2']).toContain(focusedId());
  });

  it('a held Select (auto-repeated Enter) presses once', () => {
    const play = button('play', [100, 100, 200, 80]);
    play.focus();
    expect(press('Enter').defaultPrevented).toBe(false);
    expect(press('Enter', { repeat: true }).defaultPrevented).toBe(true);
  });
});
