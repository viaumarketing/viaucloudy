import { render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { isOwnedByTarget, keyToAction, usePlayerKeyboard, type PlayerKeyAction } from './keyboard';

const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe('keyToAction', () => {
  it.each([
    [' ', { type: 'togglePlay' }],
    ['k', { type: 'togglePlay' }],
    ['K', { type: 'togglePlay' }],
    ['ArrowLeft', { type: 'seekBy', deltaMs: -10_000 }],
    ['j', { type: 'seekBy', deltaMs: -10_000 }],
    ['ArrowRight', { type: 'seekBy', deltaMs: 10_000 }],
    ['l', { type: 'seekBy', deltaMs: 10_000 }],
    ['ArrowUp', { type: 'volumeBy', delta: 0.05 }],
    ['ArrowDown', { type: 'volumeBy', delta: -0.05 }],
    ['m', { type: 'toggleMute' }],
    ['f', { type: 'toggleFullscreen' }],
    ['c', { type: 'toggleSubtitles' }],
    ['n', { type: 'nextEpisode' }],
    ['N', { type: 'nextEpisode' }],
    ['Escape', { type: 'escape' }],
    ['0', { type: 'seekToFraction', fraction: 0 }],
    ['5', { type: 'seekToFraction', fraction: 0.5 }],
  ] satisfies Array<[string, PlayerKeyAction]>)('%j → %j', (k, action) => {
    expect(keyToAction(key(k))).toEqual(action);
  });

  it('leaves browser shortcuts and unknown keys alone', () => {
    expect(keyToAction(key('f', { ctrlKey: true }))).toBeNull();
    expect(keyToAction(key('l', { metaKey: true }))).toBeNull();
    expect(keyToAction(key('ArrowLeft', { altKey: true }))).toBeNull();
    expect(keyToAction(key('x'))).toBeNull();
    expect(keyToAction(key('Tab'))).toBeNull();
    expect(keyToAction(key('Enter'))).toBeNull();
  });
});

describe('isOwnedByTarget', () => {
  const el = (html: string, selector: string) => {
    document.body.innerHTML = html;
    return document.querySelector(selector)!;
  };

  it('text fields keep every key (Esc too)', () => {
    const input = el('<input />', 'input');
    expect(isOwnedByTarget(input, 'k')).toBe(true);
    expect(isOwnedByTarget(input, 'Escape')).toBe(true);
  });

  it('menus, dialogs and tab lists keep their keys, Esc is theirs to close', () => {
    expect(isOwnedByTarget(el('<div role="menu"><div role="menuitemradio">x</div></div>', '[role=menuitemradio]'), 'ArrowDown')).toBe(true);
    expect(isOwnedByTarget(el('<div role="dialog"><button>x</button></div>', 'button'), 'k')).toBe(true);
    expect(isOwnedByTarget(el('<div role="tablist"><button role="tab">S1</button></div>', '[role=tab]'), 'ArrowRight')).toBe(true);
    expect(isOwnedByTarget(el('<div role="dialog"><button>x</button></div>', 'button'), 'Escape')).toBe(false);
  });

  it('Space / Enter activate a focused button; other shortcuts still reach the player', () => {
    const button = el('<button>Play</button>', 'button');
    expect(isOwnedByTarget(button, ' ')).toBe(true);
    expect(isOwnedByTarget(button, 'k')).toBe(false);
    expect(isOwnedByTarget(button, 'ArrowRight')).toBe(false);
  });

  it('sliders are not owners (they take their arrows with preventDefault)', () => {
    const slider = el('<div role="slider" tabindex="0"></div>', '[role=slider]');
    expect(isOwnedByTarget(slider, ' ')).toBe(false);
    expect(isOwnedByTarget(slider, 'm')).toBe(false);
  });

  it('the page body is the player', () => {
    expect(isOwnedByTarget(document.body, ' ')).toBe(false);
    expect(isOwnedByTarget(null, ' ')).toBe(false);
  });
});

describe('usePlayerKeyboard', () => {
  const press = (k: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
    const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };

  it('dispatches actions and prevents the browser default (page scroll on Space)', () => {
    const onAction = vi.fn();
    renderHook(() => usePlayerKeyboard({ onAction }));
    const event = press(' ');
    expect(onAction).toHaveBeenCalledWith({ type: 'togglePlay' }, event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('skips presses another handler already took (an open menu closing on Esc)', () => {
    const onAction = vi.fn();
    renderHook(() => usePlayerKeyboard({ onAction }));
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault();
    document.body.dispatchEvent(event);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('leaves Space on a focused button to the button', () => {
    const onAction = vi.fn();
    renderHook(() => usePlayerKeyboard({ onAction }));
    const { getByRole } = render(<button type="button">Episodes</button>);
    const event = press(' ', {}, getByRole('button'));
    expect(onAction).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('repeats seeks and volume while a key is held, but not toggles', () => {
    const onAction = vi.fn();
    renderHook(() => usePlayerKeyboard({ onAction }));
    press('ArrowRight', { repeat: true });
    press('ArrowRight', { repeat: true });
    press('f', { repeat: true });
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it('keeps the browser default when the action did not apply (no next episode)', () => {
    const onAction = vi.fn(() => false);
    renderHook(() => usePlayerKeyboard({ onAction }));
    const event = press('n');
    expect(onAction).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('disabled → nothing; unmounted → nothing', () => {
    const onAction = vi.fn();
    const { rerender, unmount } = renderHook(({ enabled }) => usePlayerKeyboard({ onAction, enabled }), {
      initialProps: { enabled: false },
    });
    press('k');
    expect(onAction).not.toHaveBeenCalled();
    rerender({ enabled: true });
    press('k');
    expect(onAction).toHaveBeenCalledTimes(1);
    unmount();
    press('k');
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
