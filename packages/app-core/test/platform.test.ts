// @vitest-environment node
import { describe, expect, it } from 'vitest';

/**
 * The main entry must load where there is no DOM (React Native / Hermes): no `window`, `document`,
 * `navigator.userAgent` or media APIs at import time or in the platform-neutral helpers.
 */
describe('platform-neutral entry', () => {
  it('imports and works without DOM globals', async () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    const core = await import('../src/index');
    expect(core.buildCapabilities('android_tv').maxResolution).toEqual({ width: 3840, height: 2160 });
    expect(core.formatRuntime(95)).toBe('1h 35m');
    const { api, session } = core.createAppClient({
      baseUrl: 'https://watch.example.test',
      identity: { platform: 'ios', deviceName: 'iPhone' },
      fetch: async () => new Response(null, { status: 401 }),
    });
    await expect(session.bootstrap()).resolves.toEqual({ status: 'signedOut', reason: 'initial' });
    expect(
      new core.PlaybackController({ api, capabilities: core.buildCapabilities('ios') }).getSnapshot().status,
    ).toBe('idle');
  });
});
