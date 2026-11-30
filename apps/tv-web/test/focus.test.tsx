// @vitest-environment jsdom
import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ScreenProvider, useBackHandler, useScreenFocus } from '../src/app/navigation';
import { Keyboard } from '../src/features/keyboard/Keyboard';
import { Focusable, FocusGroup, LONG_PRESS_MS } from '../src/focus/Focusable';
import { remote, RemoteDispatcher, PRIORITY } from '../src/lib/remote';
import { Router } from '../src/lib/router';
import { initSpatialNavigation } from '../src/platform/spatial';
import { Dialog } from '../src/ui/Dialog';

/**
 * jsdom has no layout: leaves get rectangles from this map (by focus key), containers the union of their leaves.
 * The spatial navigation measures with getBoundingClientRect, as on the TVs.
 */
const layout = new Map<string, [number, number, number, number]>();
function rectOf(el: Element): DOMRect {
  const key = el.getAttribute('data-focus-key');
  const own = key ? layout.get(key) : undefined;
  let box = own ? { l: own[0], t: own[1], r: own[0] + own[2], b: own[1] + own[3] } : null;
  if (!box) {
    for (const child of Array.from(el.querySelectorAll('[data-focus-key]'))) {
      const r = layout.get(child.getAttribute('data-focus-key')!);
      if (!r) continue;
      box = box
        ? { l: Math.min(box.l, r[0]), t: Math.min(box.t, r[1]), r: Math.max(box.r, r[0] + r[2]), b: Math.max(box.b, r[1] + r[3]) }
        : { l: r[0], t: r[1], r: r[0] + r[2], b: r[1] + r[3] };
    }
  }
  const b = box ?? { l: 0, t: 0, r: 0, b: 0 };
  return { x: b.l, y: b.t, left: b.l, top: b.t, right: b.r, bottom: b.b, width: b.r - b.l, height: b.b - b.t, toJSON: () => ({}) } as DOMRect;
}

const CODES: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27, Backspace: 8 };
/** keydown only (a key being held: `repeat` for the auto-repeat events). */
const keyDown = (k: string, extra: KeyboardEventInit = {}) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode: CODES[k], bubbles: true, ...extra }));
    await new Promise((r) => setTimeout(r, 20));
  });
/** A full press: keydown + keyup (keyup alone for repeats, which are still held). */
const key = async (k: string, extra: KeyboardEventInit = {}) => {
  await keyDown(k, extra);
  if (!extra.repeat) await keyUp(k);
};
function keyUp(k: string) {
  return act(async () => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: k, keyCode: CODES[k], bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
}
const focused = () => getCurrentFocusKey();

let detach: () => void = () => undefined;
beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return rectOf(this);
  };
  initSpatialNavigation();
  detach = remote.listen(window);
  return () => detach();
});
afterEach(() => {
  cleanup();
  layout.clear();
});

function Rows() {
  return (
    <>
      {[0, 1].map((r) => (
        <FocusGroup key={r} focusKey={`row:${r}`}>
          {[0, 1, 2, 3].map((c) => (
            <Focusable key={c} focusKey={`card:${r}:${c}`} label={`card ${r} ${c}`} />
          ))}
        </FocusGroup>
      ))}
    </>
  );
}

describe('spatial navigation flows', () => {
  it('moves along rows and comes back to the card focused last in a row (row memory)', async () => {
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) layout.set(`card:${r}:${c}`, [160 + c * 360, 600 + r * 300, 336, 189]);
    render(<Rows />);
    await act(() => setFocus('card:0:0'));
    await key('ArrowRight');
    await key('ArrowRight');
    await waitFor(() => expect(focused()).toBe('card:0:2'));
    // A row entered for the first time starts at its first card (rows set their remembered card as preferred).
    await key('ArrowDown');
    await waitFor(() => expect(focused()).toBe('card:1:0'));
    await key('ArrowRight');
    await waitFor(() => expect(focused()).toBe('card:1:1'));
    await key('ArrowUp');
    await waitFor(() => expect(focused()).toBe('card:0:2')); // remembered, not the nearest (card:0:1)
    await key('ArrowDown');
    await waitFor(() => expect(focused()).toBe('card:1:1'));
    expect(document.activeElement?.getAttribute('data-focus-key')).toBe('card:1:1'); // DOM focus follows
    expect(document.activeElement?.className).toContain('is-focused');
  });

  it('enters the rail on the current section and returns to the content where focus was', async () => {
    layout.set('nav:search', [28, 300, 72, 76]);
    layout.set('nav:home', [28, 388, 72, 76]);
    layout.set('nav:settings', [28, 476, 72, 76]);
    for (let c = 0; c < 3; c++) layout.set(`c:${c}`, [160 + c * 360, 600, 336, 189]);
    render(
      <>
        <FocusGroup focusKey="content">
          {[0, 1, 2].map((c) => (
            <Focusable key={c} focusKey={`c:${c}`} />
          ))}
        </FocusGroup>
        <FocusGroup focusKey="rail" preferredChildFocusKey="nav:home" saveLastFocusedChild={false} boundary={['up', 'down', 'left']}>
          {['search', 'home', 'settings'].map((s) => (
            <Focusable key={s} focusKey={`nav:${s}`} />
          ))}
        </FocusGroup>
      </>,
    );
    await act(() => setFocus('c:1'));
    await key('ArrowLeft');
    await key('ArrowLeft');
    await waitFor(() => expect(focused()).toBe('nav:home'));
    await key('ArrowUp');
    await waitFor(() => expect(focused()).toBe('nav:search'));
    await key('ArrowUp'); // trapped
    await key('ArrowLeft'); // trapped
    expect(focused()).toBe('nav:search');
    await key('ArrowRight');
    await waitFor(() => expect(focused()).toBe('c:0'));
    await key('ArrowLeft');
    await waitFor(() => expect(focused()).toBe('nav:home')); // always the current section
  });

  it('keeps focus inside a dialog, closes it with Back and gives focus back', async () => {
    layout.set('opener', [100, 100, 200, 80]);
    layout.set('other', [100, 300, 200, 80]);
    layout.set('ok', [800, 500, 200, 80]);
    layout.set('cancel', [1050, 500, 200, 80]);
    function Screen() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Focusable focusKey="opener" onEnter={() => setOpen(true)} />
          <Focusable focusKey="other" />
          {open ? (
            <Dialog title="Sure?" onClose={() => setOpen(false)} initialFocusKey="ok" testId="dlg">
              <FocusGroup className="row">
                <Focusable focusKey="ok" />
                <Focusable focusKey="cancel" />
              </FocusGroup>
            </Dialog>
          ) : null}
        </>
      );
    }
    const view = render(<Screen />);
    await act(() => setFocus('opener'));
    await key('Enter');
    await waitFor(() => expect(focused()).toBe('ok'));
    await key('ArrowLeft');
    await key('ArrowUp');
    expect(focused()).toBe('ok');
    await key('ArrowRight');
    await waitFor(() => expect(focused()).toBe('cancel'));
    await key('Escape');
    await waitFor(() => expect(view.queryByTestId('dlg')).toBeNull());
    await waitFor(() => expect(focused()).toBe('opener'));
  });

  it('tells a short press from holding OK, and ignores auto-repeat', async () => {
    layout.set('card', [100, 100, 300, 170]);
    layout.set('button', [100, 400, 300, 80]);
    const onEnter = vi.fn();
    const onLong = vi.fn();
    const onButton = vi.fn();
    render(
      <>
        <Focusable focusKey="card" onEnter={onEnter} onLongEnter={onLong} />
        <Focusable focusKey="button" onEnter={onButton} />
      </>,
    );
    await act(() => setFocus('card'));
    await keyDown('Enter');
    expect(onEnter).not.toHaveBeenCalled(); // acts on release
    await keyUp('Enter');
    expect(onEnter).toHaveBeenCalledTimes(1);
    await keyDown('Enter');
    await act(() => new Promise((r) => setTimeout(r, LONG_PRESS_MS + 50)));
    await keyDown('Enter', { repeat: true });
    await keyUp('Enter');
    expect(onLong).toHaveBeenCalledTimes(1);
    expect(onEnter).toHaveBeenCalledTimes(1);
    await act(() => setFocus('button'));
    await keyDown('Enter');
    await keyDown('Enter', { repeat: true });
    await keyDown('Enter', { repeat: true });
    await keyUp('Enter');
    expect(onButton).toHaveBeenCalledTimes(1);
  });

  it('restores the focus a screen had when the viewer comes back to it', async () => {
    layout.set('a', [0, 0, 100, 100]);
    layout.set('b', [200, 0, 100, 100]);
    const router = new Router({ initialPath: '/home' });
    router.getCurrent().memory.set('focus', 'b');
    function Screen() {
      useScreenFocus('a');
      return (
        <>
          <Focusable focusKey="a" />
          <Focusable focusKey="b" />
        </>
      );
    }
    render(
      <ScreenProvider entry={router.getCurrent()}>
        <Screen />
      </ScreenProvider>,
    );
    await waitFor(() => expect(focused()).toBe('b'));
    expect(router.getCurrent().memory.has('focus')).toBe(false);
  });
});

describe('remote keys', () => {
  it('offers keys to the innermost / highest priority handler first; a consumed key stops there', () => {
    const d = new RemoteDispatcher();
    const calls: string[] = [];
    d.add(() => {
      calls.push('fallback');
      return true;
    }, PRIORITY.fallback);
    const removeScreen = d.add((k) => {
      calls.push(`screen:${k}`);
      return k === 'back';
    });
    d.add((k) => {
      calls.push(`dialog:${k}`);
      return false;
    }, PRIORITY.dialog);
    expect(d.dispatch(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true);
    expect(calls).toEqual(['dialog:back', 'screen:back']);
    calls.length = 0;
    removeScreen();
    d.dispatch(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(calls).toEqual(['dialog:back', 'fallback']);
  });

  it('runs Back handlers registered later first (a panel before its screen)', async () => {
    const order: string[] = [];
    function Panel() {
      useBackHandler(() => {
        order.push('panel');
        return true;
      });
      return null;
    }
    function Screen({ panel }: { panel: boolean }) {
      useBackHandler(() => {
        order.push('screen');
        return true;
      });
      return panel ? <Panel /> : null;
    }
    const view = render(<Screen panel={false} />);
    view.rerender(<Screen panel />);
    await key('Escape');
    expect(order).toEqual(['panel']);
    view.rerender(<Screen panel={false} />);
    await key('Backspace');
    expect(order).toEqual(['panel', 'screen']);
    await key('Escape', { repeat: true }); // held Back: one step only
    expect(order).toEqual(['panel', 'screen']);
  });
});

describe('on-screen keyboard', () => {
  it('types with the D-pad and with a hardware keyboard; Backspace deletes, then goes Back', async () => {
    const values: string[] = [];
    function Field() {
      const [value, setValue] = useState('');
      values.push(value);
      return <Keyboard mode="search" value={value} onChange={setValue} />;
    }
    const back = vi.fn(() => true);
    function WithBack() {
      useBackHandler(back);
      return <Field />;
    }
    render(<WithBack />);
    // Lay the keys out in their grid (7 columns).
    document.querySelectorAll('[data-focus-key^="keyboard:"]').forEach((el, i) => {
      layout.set(el.getAttribute('data-focus-key')!, [(i % 7) * 98, Math.floor(i / 7) * 86, 88, 76]);
    });
    await act(() => setFocus('keyboard'));
    await waitFor(() => expect(focused()).toBe('keyboard:k:a'));
    await key('Enter');
    await key('ArrowRight');
    await key('Enter');
    await waitFor(() => expect(values.at(-1)).toBe('ab'));
    await key('x');
    await key('y');
    await waitFor(() => expect(values.at(-1)).toBe('abxy'));
    await key('Backspace');
    await waitFor(() => expect(values.at(-1)).toBe('abx'));
    expect(back).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) await key('Backspace');
    await waitFor(() => expect(values.at(-1)).toBe(''));
    await key('Backspace', { repeat: true }); // still holding: stop at empty
    expect(back).not.toHaveBeenCalled();
    await key('Backspace');
    expect(back).toHaveBeenCalledTimes(1);
  });
});
