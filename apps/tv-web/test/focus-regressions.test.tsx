// @vitest-environment jsdom
import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ScreenProvider, useScreenFocus } from '../src/app/navigation';
import { ServerScreen } from '../src/features/server/ServerScreen';
import { Focusable, FocusGroup } from '../src/focus/Focusable';
import { remote } from '../src/lib/remote';
import { Router } from '../src/lib/router';
import { ServerProvider, useServer } from '../src/lib/server';
import { initSpatialNavigation } from '../src/platform/spatial';
import { ToastProvider } from '../src/ui/Toast';

/**
 * Focus regressions found on the live server: dead ends where nothing had focus (error states, a retry that
 * succeeded), and Back on the first-run server screen. Same jsdom layout approach as focus.test.tsx: leaves get
 * rectangles by focus key, containers the union of their leaves.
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
const key = (k: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode: CODES[k], bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: k, keyCode: CODES[k], bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  });
const focused = () => getCurrentFocusKey();

beforeAll(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    return rectOf(this);
  };
  // jsdom has no scrolling: the focus mirror's preventScroll is irrelevant here.
  HTMLElement.prototype.scrollTo = () => undefined;
  initSpatialNavigation();
  const detach = remote.listen(window);
  return () => detach();
});
afterEach(() => {
  cleanup();
  layout.clear();
  localStorage.clear();
});

describe('screen focus after an error', () => {
  it('moves to the content once Try again succeeded (the retry button is gone)', async () => {
    layout.set('retry', [0, 0, 100, 50]);
    layout.set('content', [0, 100, 100, 50]);
    const router = new Router({ initialPath: '/home' });
    let recover: () => void = () => undefined;
    function Screen() {
      const [failed, setFailed] = useState(true);
      recover = () => setFailed(false);
      useScreenFocus(failed ? 'retry' : 'content', true, failed ? 'error' : 'content');
      return failed ? <Focusable focusKey="retry" /> : <Focusable focusKey="content" />;
    }
    render(
      <ScreenProvider entry={router.getCurrent()}>
        <Screen />
      </ScreenProvider>,
    );
    await waitFor(() => expect(focused()).toBe('retry'));
    act(() => recover());
    await waitFor(() => expect(focused()).toBe('content'));
  });

  it('a screen that is not ready yet takes no focus, then its default once ready', async () => {
    layout.set('first', [0, 0, 100, 50]);
    const router = new Router({ initialPath: '/my-list' });
    let load: () => void = () => undefined;
    function Screen() {
      const [ready, setReady] = useState(false);
      load = () => setReady(true);
      useScreenFocus('first', ready);
      return ready ? <Focusable focusKey="first" /> : null;
    }
    render(
      <ScreenProvider entry={router.getCurrent()}>
        <Screen />
      </ScreenProvider>,
    );
    act(() => load());
    await waitFor(() => expect(focused()).toBe('first'));
  });
});

describe('nothing focused', () => {
  it('an arrow key lands on the force-focus group (the navigation rail) instead of doing nothing', async () => {
    layout.set('nav:search', [0, 100, 72, 72]);
    layout.set('nav:home', [0, 200, 72, 72]);
    layout.set('content-a', [300, 100, 300, 200]);
    function Shell() {
      return (
        <>
          <FocusGroup focusKey="rail" forceFocus preferredChildFocusKey="nav:home" saveLastFocusedChild={false}>
            <Focusable focusKey="nav:search" />
            <Focusable focusKey="nav:home" />
          </FocusGroup>
          <FocusGroup focusKey="content">
            <Focusable focusKey="content-a" disabled />
          </FocusGroup>
        </>
      );
    }
    render(<Shell />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    // Whatever had focus before is gone (an error state's button, the previous test's screen), as in the app.
    expect(['nav:search', 'nav:home']).not.toContain(focused());
    await key('ArrowDown');
    await waitFor(() => expect(focused()).toBe('nav:home'));
  });
});

describe('first-run server screen', () => {
  function Harness({ start }: { start?: string }) {
    const server = useServer();
    const [primed, setPrimed] = useState(false);
    useEffect(() => {
      if (start && !primed) {
        server.setServer(start);
        server.forget(); // "Change server"
      }
      setPrimed(true);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    if (!primed) return null;
    return server.url ? <div data-testid="connected">{server.url}</div> : <ServerScreen />;
  }
  const mount = (start?: string) =>
    render(
      <ServerProvider>
        <ToastProvider>
          <Harness start={start} />
        </ToastProvider>
      </ServerProvider>,
    );

  it('Back on the very first launch asks to leave the app (TV store certification)', async () => {
    mount();
    await screen.findByTestId('server-screen');
    expect(screen.queryByTestId('server-back')).toBeNull();
    await key('Escape');
    expect(await screen.findByTestId('exit-dialog')).toBeTruthy();
    await key('Escape'); // Back closes the prompt again
    await waitFor(() => expect(screen.queryByTestId('exit-dialog')).toBeNull());
  });

  it('after "Change server", Back returns to the server used before (no retyping)', async () => {
    mount('https://watch.example.com');
    await screen.findByTestId('server-screen');
    expect(screen.getByTestId('server-back').textContent).toContain('watch.example.com');
    await key('Escape');
    expect((await screen.findByTestId('connected')).textContent).toBe('https://watch.example.com');
    expect(localStorage.getItem('viaucloudy.tv.server')).toBe('https://watch.example.com');
  });

  it('typing on a hardware keyboard does not reach the address field behind the exit prompt', async () => {
    mount();
    await screen.findByTestId('server-screen');
    await act(async () => {
      await setFocus('server-kb');
    });
    await key('a');
    await waitFor(() => expect(screen.getByTestId('server-address').textContent).toContain('a'));
    // Back with something typed deletes it first; on the empty field it opens the exit prompt.
    await key('Backspace');
    await key('Escape');
    expect(await screen.findByTestId('exit-dialog')).toBeTruthy();
    const typed = () => screen.getByTestId('server-address').querySelector('.text-field-value')?.textContent ?? '';
    expect(typed()).toBe('');
    await key('x');
    await key('y');
    await key(' ');
    expect(typed()).toBe('');
    expect(screen.getByTestId('exit-dialog')).toBeTruthy();
    // Closed again, the keyboard types as before.
    await key('Escape');
    await waitFor(() => expect(screen.queryByTestId('exit-dialog')).toBeNull());
    await key('z');
    await waitFor(() => expect(typed()).toBe('z'));
  });

  it('Backspace deletes what was typed before it goes Back', async () => {
    mount();
    await screen.findByTestId('server-screen');
    await act(async () => {
      await setFocus('server-kb');
    });
    await key('a');
    await key('b');
    await waitFor(() => expect(screen.getByTestId('server-address').textContent).toContain('ab'));
    await key('Backspace');
    await waitFor(() => expect(screen.getByTestId('server-address').textContent).not.toContain('ab'));
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
  });
});
