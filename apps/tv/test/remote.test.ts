import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/tv/primitives', () => ({ useTVEventHandler: () => undefined }));
const { normalizeRemoteEvent } = await import('../src/tv/remote');
const { remoteEventForKey } = await import('../src/tv/remoteKeys');

describe('remote events', () => {
  it('keeps presses and drops key releases (Android TV reports both)', () => {
    expect(normalizeRemoteEvent({ eventType: 'right', eventKeyAction: 0 as never })).toBe('right');
    expect(normalizeRemoteEvent({ eventType: 'right', eventKeyAction: 1 as never })).toBeNull();
    expect(normalizeRemoteEvent({ eventType: 'select' })).toBe('select'); // Apple TV: no action
    expect(normalizeRemoteEvent({ eventType: 'playPause', eventKeyAction: 'up' })).toBeNull();
  });

  it('ignores focus bookkeeping and swipe events', () => {
    expect(normalizeRemoteEvent({ eventType: 'focus' })).toBeNull();
    expect(normalizeRemoteEvent({ eventType: 'blur' })).toBeNull();
    expect(normalizeRemoteEvent({ eventType: 'swipeLeft' })).toBeNull();
    expect(normalizeRemoteEvent(null)).toBeNull();
  });

  it('maps the browser keyboard to remote buttons in the web preview', () => {
    expect(remoteEventForKey('ArrowLeft', false, false)).toEqual({ eventType: 'left', action: 0 });
    expect(remoteEventForKey('Enter', false, false)).toEqual({ eventType: 'select', action: 0 });
    expect(remoteEventForKey('Enter', false, true)).toEqual({ eventType: 'longSelect', action: 0 });
    expect(remoteEventForKey(' ', true, false)).toEqual({ eventType: 'playPause', action: 1 });
    expect(remoteEventForKey('MediaFastForward', false, false)?.eventType).toBe('fastForward');
    expect(remoteEventForKey('a', false, false)).toBeNull();
  });
});
