import { describe, expect, it, vi } from 'vitest';
import { BackStack, shouldCaptureMenuKey } from '../src/tv/backStack';

describe('BackStack (remote Back / Menu)', () => {
  it('offers the press to the newest handler first and stops at the first that handles it', () => {
    const stack = new BackStack();
    const calls: string[] = [];
    stack.push(() => (calls.push('screen'), true));
    stack.push(() => (calls.push('menu'), true));
    expect(stack.dispatch()).toBe(true);
    expect(calls).toEqual(['menu']);
  });

  it('falls through handlers that decline, and reports unhandled presses', () => {
    const stack = new BackStack();
    const outer = vi.fn(() => false);
    const inner = vi.fn(() => false);
    stack.push(outer);
    stack.push(inner);
    expect(stack.dispatch()).toBe(false);
    expect(inner).toHaveBeenCalledBefore(outer);
  });

  it('removes handlers and notifies subscribers of every change', () => {
    const stack = new BackStack();
    const listener = vi.fn();
    stack.subscribe(listener);
    const remove = stack.push(() => true);
    expect(stack.size).toBe(1);
    remove();
    remove(); // idempotent
    expect(stack.size).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(stack.dispatch()).toBe(false);
  });

  it('captures the Apple TV Menu key only when there is somewhere to go back to', () => {
    expect(shouldCaptureMenuKey(0, false)).toBe(false);
    expect(shouldCaptureMenuKey(1, false)).toBe(true);
    expect(shouldCaptureMenuKey(0, true)).toBe(true);
  });
});
